/**
 * AI Prompt 撰寫規範
 *
 * 1. 中性客觀：僅使用規格陳述句，不使用角色設定語氣、禮貌請求詞或情緒／強調修飾詞。
 * 2. 禁止舉例：不提供具體詞彙、句型或輸入輸出範例，避免模型過度錨定特定內容。
 * 3. 明確定義規格：清楚界定輸入特性、處理邊界、欄位型別與長度／預設值條件。
 * 4. 嚴格輸出格式：直接定義 JSON Schema 與禁止輸出額外文字（含 Markdown 標記）的限制。
 */

import type {
  ByokConfig,
  ByokProvider,
  ParsedNoteInput,
  Todo,
  VoiceEditSuggestion,
} from '../types';
import { isNoteIconId, loadIconTemplates, NOTE_ICON_META } from './noteIcons';

export interface ProviderPreset {
  label: string;
  defaultBaseUrl: string;
  requiresKey: boolean;
  placeholderKey: string;
}

export interface DetectedModel {
  id: string;
  label: string;
}

export const PROVIDER_PRESETS: Record<ByokProvider, ProviderPreset> = {
  gemini: {
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresKey: true,
    placeholderKey: 'AIzaSy...',
  },
  groq: {
    label: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    requiresKey: true,
    placeholderKey: 'gsk_...',
  },
  openai: {
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    placeholderKey: 'sk-...',
  },
  claude: {
    label: 'Anthropic Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    requiresKey: true,
    placeholderKey: 'sk-ant-...',
  },
  openrouter: {
    label: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    requiresKey: true,
    placeholderKey: 'sk-or-v1-...',
  },
  ollama: {
    label: 'Ollama（本機）',
    defaultBaseUrl: 'http://localhost:11434/v1',
    requiresKey: false,
    placeholderKey: '本機 Ollama 免填 Key',
  },
};

const MAX_AI_ITEMS = 20;
const MAX_AI_TITLE_LENGTH = 120;
const MAX_AI_CONTEXT_LENGTH = 2000;
const MAX_AI_TAGS_COUNT = 6;
const MAX_AI_TAG_LENGTH = 30;
const MAX_AI_SUMMARY_LENGTH = 160;
const MAX_PROMPT_FIELD_LENGTH = 24;

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength).trim() : value;
}

/**
 * 驗證並正規化供應商 Base URL，防止 localStorage 遭竄改後將 API Key 導向惡意伺服器。
 */
export function resolveSafeBaseUrl(
  provider: ByokProvider,
  rawBaseUrl?: string
): { url: string; valid: boolean } {
  const preset = PROVIDER_PRESETS[provider];
  const candidate = (rawBaseUrl ?? '').trim();
  if (!candidate) {
    return { url: preset.defaultBaseUrl, valid: true };
  }

  try {
    const parsed = new URL(candidate);
    const defaultOrigin = new URL(preset.defaultBaseUrl).origin;

    if (provider === 'ollama') {
      const isLocalHttp =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (isLocalHttp || parsed.protocol === 'https:') {
        return { url: candidate.replace(/\/+$/, ''), valid: true };
      }
      return { url: preset.defaultBaseUrl, valid: false };
    }

    if (parsed.protocol === 'https:' && parsed.origin === defaultOrigin) {
      return { url: candidate.replace(/\/+$/, ''), valid: true };
    }
    return { url: preset.defaultBaseUrl, valid: false };
  } catch {
    return { url: preset.defaultBaseUrl, valid: false };
  }
}

export async function fetchAvailableModels(params: {
  provider: ByokProvider;
  baseUrl: string;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<DetectedModel[]> {
  const { provider, baseUrl, apiKey, signal } = params;
  const preset = PROVIDER_PRESETS[provider];
  const trimmedKey = apiKey.trim();

  if (preset.requiresKey && !trimmedKey) {
    return [];
  }

  const { url: cleanBaseUrl, valid } = resolveSafeBaseUrl(provider, baseUrl);
  if (!valid) {
    throw new Error(`不允許的 ${preset.label} API Base URL`);
  }

  if (provider === 'gemini') {
    const res = await fetch(`${cleanBaseUrl}/models`, {
      method: 'GET',
      signal,
      headers: {
        'x-goog-api-key': trimmedKey,
      },
    });
    if (!res.ok) {
      throw new Error(`無法取得 Gemini 模型清單 (${res.status})`);
    }
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const seen = new Set<string>();
    const results: DetectedModel[] = [];
    for (const item of data.models ?? []) {
      if (
        !Array.isArray(item.supportedGenerationMethods) ||
        !item.supportedGenerationMethods.includes('generateContent')
      ) {
        continue;
      }
      const id = (item.name ?? '').replace(/^models\//, '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      results.push({
        id,
        label: item.displayName ? `${item.displayName} (${id})` : id,
      });
    }
    return results;
  }

  if (provider === 'claude') {
    const res = await fetch(`${cleanBaseUrl}/models`, {
      method: 'GET',
      signal,
      headers: {
        'x-api-key': trimmedKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    });
    if (!res.ok) {
      throw new Error(`無法取得 Claude 模型清單 (${res.status})`);
    }
    const data = (await res.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
    };
    const seen = new Set<string>();
    const results: DetectedModel[] = [];
    for (const item of data.data ?? []) {
      const id = item.id?.trim() ?? '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      results.push({
        id,
        label: item.display_name ? `${item.display_name} (${id})` : id,
      });
    }
    return results;
  }

  // OpenAI / Groq / OpenRouter / Ollama (皆相容 /models)
  const headers: Record<string, string> = {};
  if (trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }
  if (provider === 'openrouter') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      headers['HTTP-Referer'] = window.location.origin;
    }
    headers['X-Title'] = 'Voice-it Todo';
  }
  const res = await fetch(`${cleanBaseUrl}/models`, {
    method: 'GET',
    signal,
    headers,
  });
  if (!res.ok) {
    throw new Error(`無法取得 ${preset.label} 模型清單 (${res.status})`);
  }
  const data = (await res.json()) as {
    data?: Array<{ id?: string; name?: string }>;
  };
  const seen = new Set<string>();
  const results: DetectedModel[] = [];
  for (const item of data.data ?? []) {
    const id = item.id?.trim() ?? '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = item.name && item.name !== id ? `${item.name} (${id})` : id;
    results.push({ id, label });
  }
  return results.sort((a, b) => a.id.localeCompare(b.id));
}

const ICON_GUIDE = NOTE_ICON_META.map((item) => `${item.id}(${item.hint})`).join('、');

function sanitizePromptFieldName(raw: string): string {
  return raw
    .replace(/[\r\n\t`"'{}[\]\\<>]/g, '')
    .trim()
    .slice(0, MAX_PROMPT_FIELD_LENGTH);
}

export function buildSystemPrompt(): string {
  const templates = loadIconTemplates();
  const rulesWithFields: string[] = [];

  for (const [id, config] of Object.entries(templates)) {
    if (id === 'sticky-note' || !isNoteIconId(id)) continue;
    if (config?.enabled && Array.isArray(config.fields) && config.fields.length > 0) {
      const safeFields = config.fields
        .map((f) => sanitizePromptFieldName(String(f)))
        .filter(Boolean)
        .slice(0, 6);
      if (safeFields.length === 0) continue;
      const fieldDesc = safeFields.map((f) => `${f}：string`).join(' / ');
      rulesWithFields.push(`- icon 為 "${id}" 時，contextNote 欄位格式：${fieldDesc}`);
    }
  }

  const fieldInstructions =
    rulesWithFields.length > 0
      ? `\n自訂圖示欄位需求：\n${rulesWithFields.join('\n')}`
      : '';

  return [
    '任務：將輸入文字校正並轉換為單筆結構化待辦資料。',
    '輸入處理：輸入可能來自語音辨識（單一語言或包含多語言混用）。依輸入主要語言輸出並保留專有名詞與外文詞彙；依上下文修正同音錯字、漏字與標點，移除無意義語助詞，維持原始語意。',
    '欄位規格：',
    '1. title：字串，核心行動標題，建議 4 至 16 字（或簡短片語）。',
    '2. contextNote：字串，整合所有待辦細節、多項任務內容、原因、背景、對象、時間期限、地點、數量與規格；無額外資訊時為空字串 ""。',
    '3. tags：字串陣列，擷取關鍵時間與情境標籤；輸入包含 #標籤 時移除 # 符號後納入。',
    `4. icon：字串，值必須為以下 ID 之一：${ICON_GUIDE}。`,
    '輸出格式：固定輸出單一合法 JSON 物件，不拆分多筆，不含 Markdown 標記或額外說明文字：',
    '{"title":"string","contextNote":"string","tags":["string"],"icon":"string"}',
    fieldInstructions,
  ]
    .filter(Boolean)
    .join('\n');
}

interface RawAiItem {
  title?: unknown;
  contextNote?: unknown;
  tags?: unknown;
  icon?: unknown;
}

function normalizeAiTags(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  return rawTags
    .map((t) => truncateText(String(t).trim(), MAX_AI_TAG_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_AI_TAGS_COUNT);
}

function normalizeAiItem(item: RawAiItem, rawText: string): ParsedNoteInput | null {
  if (typeof item.title !== 'string' || !item.title.trim()) {
    return null;
  }
  const icon = isNoteIconId(item.icon) ? item.icon : undefined;
  const title = truncateText(item.title.trim(), MAX_AI_TITLE_LENGTH);
  const contextNote =
    typeof item.contextNote === 'string'
      ? truncateText(item.contextNote.trim(), MAX_AI_CONTEXT_LENGTH)
      : '';

  return {
    title,
    contextNote,
    transcript: rawText,
    tags: normalizeAiTags(item.tags),
    icon,
  };
}

function extractParsedItem(text: string, rawText: string): ParsedNoteInput | null {
  const cleanedText = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const match = cleanedText.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as RawAiItem & { items?: RawAiItem[] };
    const candidates = (Array.isArray(parsed.items) ? parsed.items : [parsed])
      .slice(0, MAX_AI_ITEMS)
      .map((item) => normalizeAiItem(item, rawText))
      .filter((item): item is ParsedNoteInput => item !== null);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    // 若模型仍回傳多筆陣列，合併為單一張便利貼內容以符合單卡規格
    const [first, ...rest] = candidates;
    const extraLines = rest.map((item) =>
      item.contextNote ? `• ${item.title}：${item.contextNote}` : `• ${item.title}`
    );
    const mergedContext = [first.contextNote, ...extraLines]
      .filter(Boolean)
      .join('\n');
    const mergedTags = Array.from(
      new Set(candidates.flatMap((item) => item.tags))
    ).slice(0, MAX_AI_TAGS_COUNT);

    return {
      title: first.title,
      contextNote: truncateText(mergedContext, MAX_AI_CONTEXT_LENGTH),
      transcript: rawText,
      tags: mergedTags,
      icon: first.icon,
    };
  } catch {
    return null;
  }
}

async function callByokLlm(
  systemPrompt: string,
  userPrompt: string,
  config: ByokConfig,
  options: { temperature?: number; maxTokens?: number; jsonMode?: boolean } = {}
): Promise<string> {
  const preset = PROVIDER_PRESETS[config.provider];
  if (!config.enabled) {
    throw new Error('尚未啟用 AI 金鑰設定');
  }
  if (preset.requiresKey && !config.apiKey.trim()) {
    throw new Error(`請先填寫 ${preset.label} API 金鑰`);
  }

  const { url: baseUrl, valid } = resolveSafeBaseUrl(config.provider, config.baseUrl);
  if (!valid) {
    throw new Error(`不允許的 ${preset.label} API Base URL`);
  }
  const model = config.model.trim();
  if (!model) {
    throw new Error('請先選擇或輸入 AI 模型名稱');
  }

  const temperature = options.temperature ?? 0.2;
  const maxTokens = options.maxTokens ?? 1536;

  if (config.provider === 'gemini') {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const generationConfig: Record<string, unknown> = {
      temperature,
      maxOutputTokens: maxTokens,
    };
    if (options.jsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey.trim(),
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig,
      }),
    });
    if (!res.ok) throw new Error(`Gemini API 錯誤 (${res.status})`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  if (config.provider === 'claude') {
    const res = await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) throw new Error(`Claude API 錯誤 (${res.status})`);
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return data.content?.find((b) => b.type === 'text')?.text ?? '';
  }

  // OpenAI / Groq / OpenRouter / Ollama (皆相容 /chat/completions)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }
  if (config.provider === 'openrouter') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      headers['HTTP-Referer'] = window.location.origin;
    }
    headers['X-Title'] = 'Voice-it Todo';
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`${preset.label} API 錯誤 (${res.status})`);
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? '';
}

export async function parseNoteWithByok(
  rawText: string,
  config: ByokConfig
): Promise<ParsedNoteInput | null> {
  const preset = PROVIDER_PRESETS[config.provider];
  if (!config.enabled) return null;
  if (preset.requiresKey && !config.apiKey.trim()) return null;
  if (!config.model.trim()) return null;

  const systemPrompt = buildSystemPrompt();
  const rawResponseText = await callByokLlm(systemPrompt, rawText, config, {
    jsonMode: true,
    maxTokens: 1536,
  });
  const item = extractParsedItem(rawResponseText, rawText);
  if (!item) {
    throw new Error('AI 回傳格式無法解析，請稍後再試或切換模型');
  }
  return item;
}

/**
 * 僅校對語音辨識產生的同音錯字、漏字與標點，不拆分卡片。
 */
export async function proofreadTranscriptWithByok(
  input: { title: string; contextNote: string },
  config: ByokConfig
): Promise<{ title: string; contextNote: string }> {
  const systemPrompt = [
    '任務：語音逐字稿校對。',
    '處理規格：輸入可能為單一語言或包含多語言混用。針對輸入 JSON 的 title 與 contextNote，依輸入主要語言與上下文修正同音錯字、漏字與標點符號，保留專有名詞、外文詞彙、原始語意與 #標籤，不拆分項目且不增補未提及內容。',
    '輸出格式：僅輸出合法 JSON 物件，不含 Markdown 標記或額外說明文字：{"title":"string","contextNote":"string"}',
  ].join('\n');

  const userPrompt = JSON.stringify({
    title: input.title,
    contextNote: input.contextNote,
  });

  const rawResponseText = await callByokLlm(systemPrompt, userPrompt, config, {
    temperature: 0.1,
    maxTokens: 512,
  });

  const match = rawResponseText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error('AI 未回傳有效的校對結果');
  }

  const parsed = JSON.parse(match[0]) as { title?: unknown; contextNote?: unknown };
  const nextTitle =
    typeof parsed.title === 'string'
      ? truncateText(parsed.title.trim(), MAX_AI_TITLE_LENGTH)
      : input.title;
  const nextContext =
    typeof parsed.contextNote === 'string'
      ? truncateText(parsed.contextNote.trim(), MAX_AI_CONTEXT_LENGTH)
      : input.contextNote;

  return {
    title: nextTitle || input.title,
    contextNote: nextContext,
  };
}

/**
 * 依據使用者的口述修改指令，更新既有待辦事項並回傳預覽建議。
 */
export async function editTodoWithVoice(
  todo: Pick<Todo, 'title' | 'contextNote' | 'tags' | 'icon'>,
  instruction: string,
  config: ByokConfig
): Promise<VoiceEditSuggestion> {
  const systemPrompt = [
    '任務：繁體中文待辦資料更新。',
    '處理規格：依據輸入中的 voiceInstruction 更新 currentTodo。voiceInstruction 可能包含台灣中文同音錯字，需依上下文還原語意後套用變更；僅更新指令指定之欄位，未提及欄位維持原值。',
    `欄位規格：icon 必須為以下 ID 之一（無變更需求時維持原值）：${ICON_GUIDE}；summary 為一句話描述本次欄位變更內容。`,
    '輸出格式：僅輸出合法 JSON 物件，不含 Markdown 標記或額外說明文字：',
    '{"title":"string","contextNote":"string","tags":["string"],"icon":"string","summary":"string"}',
  ].join('\n');

  const userPrompt = JSON.stringify({
    currentTodo: {
      title: todo.title,
      contextNote: todo.contextNote,
      tags: todo.tags,
      icon: todo.icon ?? 'sticky-note',
    },
    voiceInstruction: instruction,
  });

  const rawResponseText = await callByokLlm(systemPrompt, userPrompt, config, {
    temperature: 0.15,
    maxTokens: 512,
  });

  const match = rawResponseText.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error('AI 未回傳有效的修改建議');
  }

  const parsed = JSON.parse(match[0]) as {
    title?: unknown;
    contextNote?: unknown;
    tags?: unknown;
    icon?: unknown;
    summary?: unknown;
  };

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? truncateText(parsed.title.trim(), MAX_AI_TITLE_LENGTH)
      : todo.title;
  const contextNote =
    typeof parsed.contextNote === 'string'
      ? truncateText(parsed.contextNote.trim(), MAX_AI_CONTEXT_LENGTH)
      : todo.contextNote;
  const tags = Array.isArray(parsed.tags)
    ? normalizeAiTags(parsed.tags)
    : todo.tags;
  const icon = isNoteIconId(parsed.icon) ? parsed.icon : todo.icon;
  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? truncateText(parsed.summary.trim(), MAX_AI_SUMMARY_LENGTH)
      : '已依語音指令調整內容';

  return {
    title,
    contextNote,
    tags,
    icon,
    summary,
  };
}

const AUDIO_TRANSCRIPTION_PROVIDERS: ReadonlySet<ByokProvider> = new Set([
  'gemini',
  'openai',
  'groq',
]);

/**
 * 判斷供應商是否支援直接上傳音訊進行語音轉文字（STT）。
 */
export function supportsAiAudioTranscription(provider: ByokProvider): boolean {
  return AUDIO_TRANSCRIPTION_PROVIDERS.has(provider);
}

/**
 * 判斷目前的 BYOK 設定是否已具備執行 AI 語音轉錄的條件。
 */
export function isByokAudioReady(
  config: ByokConfig | undefined,
  isLocked = false
): boolean {
  if (!config || isLocked) return false;
  if (!supportsAiAudioTranscription(config.provider)) return false;
  const preset = PROVIDER_PRESETS[config.provider];
  if (preset.requiresKey && !config.apiKey.trim()) return false;
  if (config.provider === 'gemini' && !config.model.trim()) return false;
  return true;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function getAudioFilename(mimeType: string): string {
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'voice.mp4';
  if (mimeType.includes('ogg')) return 'voice.ogg';
  if (mimeType.includes('wav')) return 'voice.wav';
  return 'voice.webm';
}

/**
 * 使用已設定的 BYOK AI 供應商將錄製的音訊轉錄為繁體中文文字。
 * 支援 Gemini（multimodal inlineData）與 OpenAI / Groq（/audio/transcriptions）。
 */
export async function transcribeAudioWithByok(
  audioBlob: Blob,
  config: ByokConfig,
  lang = 'zh-TW'
): Promise<string> {
  if (!supportsAiAudioTranscription(config.provider)) {
    throw new Error(
      `${PROVIDER_PRESETS[config.provider].label} 目前不支援直接音訊轉錄，請改用 Gemini、Groq 或 OpenAI`
    );
  }

  const preset = PROVIDER_PRESETS[config.provider];
  const apiKey = config.apiKey.trim();
  if (preset.requiresKey && !apiKey) {
    throw new Error(`尚未設定 ${preset.label} API Key`);
  }

  const { url: baseUrl, valid } = resolveSafeBaseUrl(config.provider, config.baseUrl);
  if (!valid) {
    throw new Error(`不允許的 ${preset.label} API Base URL`);
  }

  const cleanMimeType = (audioBlob.type || 'audio/webm').split(';')[0].trim();

  if (config.provider === 'gemini') {
    const model = config.model.trim();
    if (!model) {
      throw new Error('尚未選擇 Gemini 模型');
    }
    const base64Audio = await blobToBase64(audioBlob);
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: '請將這段語音完整轉錄為繁體中文（台灣慣用語）。若語音中沒有清楚內容或僅為環境雜音，請回覆空字串。只輸出轉錄文字本身，不要加任何說明、引號或前綴。',
              },
              {
                inlineData: {
                  mimeType: cleanMimeType,
                  data: base64Audio,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 1024,
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini 語音轉錄失敗 (${res.status}): ${errText.slice(0, 160)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (data.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
  }

  // OpenAI / Groq Whisper 相容端點
  const sttModel =
    config.provider === 'groq'
      ? config.model.includes('whisper')
        ? config.model
        : 'whisper-large-v3-turbo'
      : config.model.includes('whisper') || config.model.includes('transcribe')
        ? config.model
        : 'whisper-1';

  const formData = new FormData();
  formData.append('file', audioBlob, getAudioFilename(cleanMimeType));
  formData.append('model', sttModel);
  formData.append('language', lang.split('-')[0] || 'zh');
  formData.append('prompt', '請使用繁體中文（台灣）輸出逐字稿。');

  const res = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: formData,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `${preset.label} 語音轉錄失敗 (${res.status}): ${errText.slice(0, 160)}`
    );
  }
  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}
