import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ByokConfig,
  VoiceDiagnosticError,
  VoiceRecognitionResult,
} from '../types';
import {
  isByokAudioReady,
  PROVIDER_PRESETS,
  supportsAiAudioTranscription,
  transcribeAudioWithByok,
} from '../utils/byokAi';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function getSupportedRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

async function diagnoseMicrophoneEnvironment(): Promise<{
  hasMicDevice: boolean | null;
  permissionState: PermissionState | null;
}> {
  let hasMicDevice: boolean | null = null;
  let permissionState: PermissionState | null = null;

  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      permissionState = status.state;
    }
  } catch {
    // 部分瀏覽器不支援查詢 microphone 權限狀態
  }

  try {
    if (navigator.mediaDevices?.enumerateDevices) {
      const devices = await navigator.mediaDevices.enumerateDevices();
      hasMicDevice = devices.some((d) => d.kind === 'audioinput');
    }
  } catch {
    // 忽略裝置列舉失敗
  }

  return { hasMicDevice, permissionState };
}

async function diagnoseBrowserSpeechError(
  rawError: string,
  byokConfig?: ByokConfig,
  byokLocked?: boolean
): Promise<VoiceDiagnosticError> {
  if (rawError === 'network' || rawError === 'service-not-allowed') {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        code: 'offline',
        rawError,
        message: '目前裝置處於離線狀態',
        detail: '請確認網路連線正常後再試一次。',
      };
    }

    const aiReady = isByokAudioReady(byokConfig, byokLocked);
    if (aiReady) {
      return {
        code: 'speech-service-unreachable',
        rawError,
        message: '無法連線至瀏覽器雲端語音服務',
        detail:
          '偵測到裝置有網路，但無法存取瀏覽器內建語音辨識伺服器（可能受瀏覽器隱私設定、VPN 或防火牆阻擋）。您已設定支援音訊的 AI 金鑰，可直接改用 AI 語音分析。',
        suggestedAction: 'switch-to-ai',
      };
    }

    return {
      code: 'speech-service-unreachable',
      rawError,
      message: '無法連線至瀏覽器雲端語音服務',
      detail:
        '偵測到裝置有網路，但無法存取瀏覽器內建語音辨識伺服器（可能受瀏覽器隱私設定、VPN 或防火牆阻擋）。可在設定中啟用「AI 語音分析」（支援 Gemini / Groq / OpenAI）作為替代方案。',
      suggestedAction: 'open-byok',
    };
  }

  if (rawError === 'not-allowed' || rawError === 'audio-capture') {
    const env = await diagnoseMicrophoneEnvironment();
    if (env.hasMicDevice === false) {
      return {
        code: 'no-microphone',
        rawError,
        message: '未偵測到可用的麥克風裝置',
        detail: '請確認麥克風已正確連接並被作業系統識別。',
      };
    }
    if (env.permissionState === 'denied' || rawError === 'not-allowed') {
      return {
        code: 'permission-denied',
        rawError,
        message: '麥克風存取權限被拒',
        detail: '請點擊網址列左側的網站權限圖示，允許使用麥克風後重試。',
      };
    }
    return {
      code: 'no-microphone',
      rawError,
      message: '無法啟動麥克風擷取音訊',
      detail: '請確認沒有其他應用程式正在獨佔麥克風裝置。',
    };
  }

  return {
    code: 'unknown',
    rawError,
    message: `語音辨識發生錯誤 (${rawError})`,
  };
}

export interface UseVoiceInputOptions {
  lang?: string;
  continuous?: boolean;
  maxAlternatives?: number;
  byokConfig?: ByokConfig;
  byokLocked?: boolean;
  onFinalTranscript?: (text: string) => void;
  onFinalResult?: (result: VoiceRecognitionResult) => void;
  onSessionEnd?: () => void;
}

export function useVoiceInput({
  lang = 'zh-TW',
  continuous = true,
  maxAlternatives = 5,
  byokConfig,
  byokLocked = false,
  onFinalTranscript,
  onFinalResult,
  onSessionEnd,
}: UseVoiceInputOptions = {}) {
  const voiceEngine = byokConfig?.voiceEngine ?? 'browser';
  const [browserSpeechSupported] = useState(() => getSpeechRecognitionCtor() !== null);
  const [mediaRecorderSupported] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof MediaRecorder !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia)
  );
  const isSupported =
    voiceEngine === 'ai' ? mediaRecorderSupported : browserSpeechSupported;

  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [diagnosticError, setDiagnosticError] = useState<VoiceDiagnosticError | null>(
    null
  );

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mountedRef = useRef(true);

  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;
  const onFinalResultRef = useRef(onFinalResult);
  onFinalResultRef.current = onFinalResult;
  const onSessionEndRef = useRef(onSessionEnd);
  onSessionEndRef.current = onSessionEnd;
  const byokConfigRef = useRef(byokConfig);
  byokConfigRef.current = byokConfig;
  const byokLockedRef = useRef(byokLocked);
  byokLockedRef.current = byokLocked;

  const clearError = useCallback(() => {
    setDiagnosticError(null);
  }, []);

  const cleanupMediaStream = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      setInterimText('');
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      setIsListening(false);
    }
  }, []);

  const startAiRecording = useCallback(async () => {
    const config = byokConfigRef.current;
    const locked = byokLockedRef.current;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setDiagnosticError({
        code: 'offline',
        message: '目前裝置處於離線狀態',
        detail: 'AI 語音分析需要網路連線，請確認連線正常後再試。',
      });
      return;
    }

    if (!config || locked) {
      setDiagnosticError({
        code: 'ai-not-configured',
        message: locked ? 'AI 金鑰目前處於鎖定狀態' : '尚未設定 AI 語音分析金鑰',
        detail: locked
          ? '請先解鎖 BYOK 金鑰，或切回瀏覽器語音。'
          : '請先在設定頁面填入 Gemini、Groq 或 OpenAI 的 API Key。',
        suggestedAction: 'open-byok',
      });
      return;
    }

    if (!supportsAiAudioTranscription(config.provider)) {
      setDiagnosticError({
        code: 'ai-unsupported-provider',
        message: `${PROVIDER_PRESETS[config.provider].label} 不支援直接音訊轉錄`,
        detail: '請在設定頁面改選 Google Gemini、Groq 或 OpenAI，或切回瀏覽器語音。',
        suggestedAction: 'open-byok',
      });
      return;
    }

    if (!isByokAudioReady(config, locked)) {
      setDiagnosticError({
        code: 'ai-not-configured',
        message: 'AI 語音分析設定尚未完成',
        detail: '請確認已填入有效的 API Key 並選擇可用模型。',
        suggestedAction: 'open-byok',
      });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setDiagnosticError({
        code: 'unsupported',
        message: '此瀏覽器不支援麥克風錄音（MediaRecorder）',
        detail: '建議改用瀏覽器原生語音或更換支援錄音的瀏覽器。',
        suggestedAction: 'switch-to-browser',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeType = getSupportedRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        cleanupMediaStream();
        mediaRecorderRef.current = null;
        if (!mountedRef.current) return;

        setIsListening(false);
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        if (chunks.length === 0) {
          setInterimText('');
          return;
        }

        const audioBlob = new Blob(chunks, {
          type: recorder.mimeType || mimeType || 'audio/webm',
        });
        if (audioBlob.size < 256) {
          setInterimText('');
          return;
        }

        const activeConfig = byokConfigRef.current;
        if (!activeConfig) {
          setInterimText('');
          return;
        }

        setIsTranscribing(true);
        setInterimText('AI 正在轉錄語音...');

        void transcribeAudioWithByok(audioBlob, activeConfig, lang)
          .then((transcript) => {
            if (!mountedRef.current) return;
            const trimmed = transcript.trim();
            if (trimmed) {
              onFinalRef.current?.(trimmed);
              onFinalResultRef.current?.({
                text: trimmed,
                alternatives: [trimmed],
              });
              onSessionEndRef.current?.();
            }
          })
          .catch((err: unknown) => {
            if (!mountedRef.current) return;
            const msg = err instanceof Error ? err.message : 'AI 語音轉錄失敗';
            setDiagnosticError({
              code: 'ai-transcription-failed',
              rawError: msg,
              message: 'AI 語音分析失敗',
              detail: msg,
              suggestedAction: 'open-byok',
            });
          })
          .finally(() => {
            if (mountedRef.current) {
              setIsTranscribing(false);
              setInterimText('');
            }
          });
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
      setInterimText('正在錄音（再次點擊麥克風停止並由 AI 轉錄）...');
    } catch (err: unknown) {
      cleanupMediaStream();
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setDiagnosticError({
          code: 'permission-denied',
          rawError: errName,
          message: '麥克風存取權限被拒',
          detail: '請點擊網址列左側的網站權限圖示，允許使用麥克風後重試。',
        });
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setDiagnosticError({
          code: 'no-microphone',
          rawError: errName,
          message: '未偵測到可用的麥克風裝置',
          detail: '請確認麥克風已正確連接並被作業系統識別。',
        });
      } else {
        setDiagnosticError({
          code: 'unknown',
          rawError: errName,
          message: '無法啟動麥克風錄音',
          detail: err instanceof Error ? err.message : undefined,
        });
      }
    }
  }, [cleanupMediaStream, lang]);

  const start = useCallback(() => {
    setDiagnosticError(null);

    if (voiceEngine === 'ai') {
      void startAiRecording();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setDiagnosticError({
        code: 'unsupported',
        message: '此瀏覽器不支援原生語音辨識',
        detail: '可改用 Chrome、Edge、Safari，或在設定中啟用「AI 語音分析」。',
        suggestedAction: 'open-byok',
      });
      return;
    }

    if (recognitionRef.current) {
      recognitionRef.current.abort();
      recognitionRef.current = null;
    }

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = continuous;
    recognition.interimResults = true;
    recognition.maxAlternatives = Math.max(1, maxAlternatives);

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      let interim = '';
      let finalChunk = '';
      const altBuckets: string[][] = [];

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalChunk += text;
          const alts: string[] = [];
          for (let a = 0; a < result.length; a += 1) {
            const altText = (result[a]?.transcript ?? '').trim();
            if (altText && !alts.includes(altText)) {
              alts.push(altText);
            }
          }
          if (alts.length > 0) {
            altBuckets.push(alts);
          }
        } else {
          interim += text;
        }
      }

      setInterimText(interim.trim());
      const trimmedFinal = finalChunk.trim();
      if (trimmedFinal) {
        // 合併同一輪的候選結果，保留第一順位與去重後的其他候選
        const mergedAlternatives: string[] = [trimmedFinal];
        if (altBuckets.length === 1) {
          for (const alt of altBuckets[0]) {
            if (!mergedAlternatives.includes(alt)) {
              mergedAlternatives.push(alt);
            }
          }
        } else if (altBuckets.length > 1) {
          const maxAltCount = Math.max(...altBuckets.map((b) => b.length));
          for (let idx = 1; idx < maxAltCount; idx += 1) {
            const combined = altBuckets.map((b) => b[idx] ?? b[0] ?? '').join('').trim();
            if (combined && !mergedAlternatives.includes(combined)) {
              mergedAlternatives.push(combined);
            }
          }
        }

        onFinalRef.current?.(trimmedFinal);
        onFinalResultRef.current?.({
          text: trimmedFinal,
          alternatives: mergedAlternatives,
        });
      }
    };

    recognition.onerror = (event) => {
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        void diagnoseBrowserSpeechError(
          event.error,
          byokConfigRef.current,
          byokLockedRef.current
        ).then((diag) => {
          if (mountedRef.current) {
            setDiagnosticError(diag);
          }
        });
      }
      setIsListening(false);
      setInterimText('');
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimText('');
      recognitionRef.current = null;
      onSessionEndRef.current?.();
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setIsListening(false);
    }
  }, [voiceEngine, startAiRecording, lang, continuous, maxAlternatives]);

  const toggle = useCallback(() => {
    if (isTranscribing) return;
    if (isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, isTranscribing, start, stop]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      recognitionRef.current?.abort();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      cleanupMediaStream();
    };
  }, [cleanupMediaStream]);

  return {
    isSupported,
    isListening,
    isTranscribing,
    interimText,
    error: diagnosticError?.message ?? null,
    diagnosticError,
    clearError,
    start,
    stop,
    toggle,
  };
}
