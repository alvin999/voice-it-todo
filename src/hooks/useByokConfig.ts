import { useCallback, useEffect, useState } from 'react';
import type { ByokConfig } from '../types';
import { PROVIDER_PRESETS, resolveSafeBaseUrl } from '../utils/byokAi';
import {
  sealApiKey,
  unsealApiKey,
  type StoredSecretEnvelope,
} from '../utils/keyCrypto';

const STORAGE_META_KEY = 'postittodo_byok_meta_v1';
const STORAGE_SECRET_KEY = 'postittodo_byok_secret_v1';
const IDLE_LOCK_TIMEOUT_MS = 15 * 60 * 1000; // 15 分鐘閒置自動鎖定

const DEFAULT_CONFIG: ByokConfig = {
  enabled: false,
  provider: 'gemini',
  model: '',
  baseUrl: PROVIDER_PRESETS.gemini.defaultBaseUrl,
  apiKey: '',
  storageMode: 'transparent',
  voiceEngine: 'browser',
};

function getDefaultMeta(): Omit<ByokConfig, 'apiKey'> {
  return {
    enabled: DEFAULT_CONFIG.enabled,
    provider: DEFAULT_CONFIG.provider,
    model: DEFAULT_CONFIG.model,
    baseUrl: DEFAULT_CONFIG.baseUrl,
    storageMode: DEFAULT_CONFIG.storageMode,
    voiceEngine: DEFAULT_CONFIG.voiceEngine,
  };
}

function loadMeta(): Omit<ByokConfig, 'apiKey'> {
  if (typeof window === 'undefined') {
    return getDefaultMeta();
  }
  try {
    const raw = localStorage.getItem(STORAGE_META_KEY);
    if (!raw) {
      return getDefaultMeta();
    }
    const parsed = JSON.parse(raw) as Partial<Omit<ByokConfig, 'apiKey'>>;
    const provider =
      parsed.provider && parsed.provider in PROVIDER_PRESETS
        ? parsed.provider
        : 'gemini';
    const safeBase = resolveSafeBaseUrl(
      provider,
      typeof parsed.baseUrl === 'string' ? parsed.baseUrl : undefined
    );
    return {
      enabled: Boolean(parsed.enabled),
      provider,
      model: typeof parsed.model === 'string' ? parsed.model : '',
      baseUrl: safeBase.url,
      storageMode: parsed.storageMode === 'password' ? 'password' : 'transparent',
      voiceEngine: parsed.voiceEngine === 'ai' ? 'ai' : 'browser',
    };
  } catch {
    return getDefaultMeta();
  }
}

function loadEnvelope(): StoredSecretEnvelope | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_SECRET_KEY);
    return raw ? (JSON.parse(raw) as StoredSecretEnvelope) : null;
  } catch {
    return null;
  }
}

export function useByokConfig() {
  const [config, setConfig] = useState<ByokConfig>(() => ({
    ...loadMeta(),
    apiKey: '',
  }));
  const [isLocked, setIsLocked] = useState(false);
  const [cryptoError, setCryptoError] = useState<string | null>(null);

  // 初始化時嘗試自動解密 (transparent) 或標記為需要密碼解鎖
  useEffect(() => {
    const envelope = loadEnvelope();
    if (!envelope) return;

    if (envelope.mode === 'password' && envelope.ciphertext) {
      setIsLocked(true);
      return;
    }

    unsealApiKey(envelope)
      .then((key) => {
        setConfig((prev) => ({ ...prev, apiKey: key }));
        setIsLocked(false);
      })
      .catch(() => {
        setCryptoError('無法讀取本機加密金鑰，請重新輸入 API Key。');
      });
  }, []);

  const unlockWithPassword = useCallback(async (password: string) => {
    const envelope = loadEnvelope();
    if (!envelope) return false;
    setCryptoError(null);
    try {
      const key = await unsealApiKey(envelope, password);
      setConfig((prev) => ({ ...prev, apiKey: key }));
      setIsLocked(false);
      return true;
    } catch {
      setCryptoError('解密密碼錯誤，請再試一次。');
      return false;
    }
  }, []);

  const saveConfig = useCallback(
    async (next: ByokConfig, password?: string) => {
      setCryptoError(null);
      const safeBase = resolveSafeBaseUrl(next.provider, next.baseUrl);
      if (!safeBase.valid) {
        throw new Error(`不允許的 ${PROVIDER_PRESETS[next.provider].label} API Base URL`);
      }
      const sanitizedNext: ByokConfig = { ...next, baseUrl: safeBase.url };
      const { apiKey, ...meta } = sanitizedNext;
      localStorage.setItem(STORAGE_META_KEY, JSON.stringify(meta));

      if (apiKey.trim()) {
        const envelope = await sealApiKey(apiKey, sanitizedNext.storageMode, password);
        localStorage.setItem(STORAGE_SECRET_KEY, JSON.stringify(envelope));
      } else {
        localStorage.removeItem(STORAGE_SECRET_KEY);
      }

      setConfig(sanitizedNext);
      setIsLocked(false);
    },
    []
  );

  const lockSession = useCallback(() => {
    const envelope = loadEnvelope();
    if (envelope?.mode === 'password' && envelope.ciphertext) {
      setConfig((prev) => ({ ...prev, apiKey: '' }));
      setIsLocked(true);
    }
  }, []);

  // 密碼模式已解鎖時，閒置超過 15 分鐘自動鎖定並清除記憶體中的金鑰
  useEffect(() => {
    if (config.storageMode !== 'password' || isLocked || !config.apiKey) {
      return;
    }

    let timer = window.setTimeout(() => {
      lockSession();
    }, IDLE_LOCK_TIMEOUT_MS);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        lockSession();
      }, IDLE_LOCK_TIMEOUT_MS);
    };

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll'];
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, { passive: true });
    }

    return () => {
      window.clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer);
      }
    };
  }, [config.storageMode, config.apiKey, isLocked, lockSession]);

  const clearApiKey = useCallback(() => {
    localStorage.removeItem(STORAGE_SECRET_KEY);
    setConfig((prev) => ({ ...prev, apiKey: '' }));
    setIsLocked(false);
    setCryptoError(null);
  }, []);

  return {
    config,
    isLocked,
    cryptoError,
    unlockWithPassword,
    saveConfig,
    lockSession,
    clearApiKey,
  };
}
