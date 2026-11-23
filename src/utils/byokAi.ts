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

  const cleanBaseUrl = (baseUrl || preset.defaultBaseUrl).replace(/\/+$/, '');

  if (provider === 'gemini') {
    const url = `${cleanBaseUrl}/models?key=${encodeURIComponent(trimmedKey)}`;
    const res = await fetch(url, { method: 'GET', signal });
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

export function buildSystemPrompt(): string {
  const templates = loadIconTemplates();
  const rulesWithFields: string[] = [];

  for (const [id, config] of Object.entries(templates)) {
    if (id === 'sticky-note') continue;
    if (config?.enabled && config.fields.length > 0) {
      const fieldDesc = config.fields.map((f) => `${f}：string`).join(' / ');
      rulesWithFields.push(`- icon 為 "${id}" 時，contextNote 欄位格式：${fieldDesc}`);
    }
  }

  const fieldInstructions =
    rulesWithFields.length > 0
      ? `\n自訂圖示欄位需求：\n${rulesWithFields.join('\n')}`
      : '';

  return [
    '任務：將輸入文字轉換為台灣繁體中文結構化待辦資料。',
    '輸入處理：輸入可能來自台灣中文語音辨識；依上下文修正同音錯字並移除語助詞，保留專有名詞與原始行動語意。',
    '欄位與拆分規格：',
    '1. items：待辦項目陣列。僅當輸入包含多個獨立待辦事項時拆分為多筆；單一待辦維持 1 筆。',
    '2. title：字串，核心行動標題，僅保留主要動作與核心對象，建議 4 至 16 字。',
    '3. contextNote：字串，包含原因、背景、對象細節、時間期限、地點、數量、規格型號與補充說明；無額外資訊時為空字串 ""。',
    '4. tags：字串陣列，擷取關鍵時間與情境標籤；輸入包含 #標籤 時移除 # 符號後納入。',
    `5. icon：字串，值必須為以下 ID 之一：${ICON_GUIDE}。`,
    '輸出格式：僅輸出合法 JSON 物件，不含 Markdown 標記或額外說明文字：',
    '{"items":[{"title":"string","contextNote":"string","tags":["string"],"icon":"string"}]}',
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

function normalizeAiItem(item: RawAiItem, rawText: string): ParsedNoteInput | null {
  if (typeof item.title !== 'string' || !item.title.trim()) {
    return null;
  }
  const icon = isNoteIconId(item.icon) ? item.icon : undefined;

  return {
    title: item.title.trim(),
    contextNote: typeof item.contextNote === 'string' ? item.contextNote.trim() : '',
    transcript: rawText,
    tags: Array.isArray(item.tags)
      ? item.tags.map((t) => String(t).trim()).filter(Boolean)
      : [],
    icon,
  };
}

function extractParsedItems(text: string, rawText: string): ParsedNoteInput[] {
  const cleanedText = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const match = cleanedText.match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]) as RawAiItem & { items?: RawAiItem[] };
    const candidates = Array.isArray(parsed.items) ? parsed.items : [parsed];
    return candidates
      .map((item) => normalizeAiItem(item, rawText))
      .filter((item): item is ParsedNoteInput => item !== null);
  } catch {
    return [];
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

  const baseUrl = (config.baseUrl || preset.defaultBaseUrl).replace(/\/+$/, '');
  const model = config.model.trim();
  if (!model) {
    throw new Error('請先選擇或輸入 AI 模型名稱');
  }

  const temperature = options.temperature ?? 0.2;
  const maxTokens = options.maxTokens ?? 1536;

  if (config.provider === 'gemini') {
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(
      config.apiKey.trim()
    )}`;
    const generationConfig: Record<string, unknown> = {
      temperature,
      maxOutputTokens: maxTokens,
    };
    if (options.jsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
): Promise<ParsedNoteInput[]> {
  const preset = PROVIDER_PRESETS[config.provider];
  if (!config.enabled) return [];
  if (preset.requiresKey && !config.apiKey.trim()) return [];
  if (!config.model.trim()) return [];

  const systemPrompt = buildSystemPrompt();
  const rawResponseText = await callByokLlm(systemPrompt, rawText, config, {
    jsonMode: true,
    maxTokens: 1536,
  });
  const items = extractParsedItems(rawResponseText, rawText);
  if (items.length === 0) {
    throw new Error('AI 回傳格式無法解析，請稍後再試或切換模型');
  }
  return items;
}

/**
 * 僅校對台灣中文語音辨識產生的同音錯字、贅詞與標點，不拆分卡片。
 */
export async function proofreadTranscriptWithByok(
  input: { title: string; contextNote: string },
  config: ByokConfig
): Promise<{ title: string; contextNote: string }> {
  const systemPrompt = [
    '任務：台灣繁體中文語音逐字稿校對。',
    '處理規格：針對輸入 JSON 的 title 與 contextNote，依上下文修正同音錯字、漏字與標點符號；維持單筆結構、原始語意、語氣與 #標籤 不變，不拆分項目且不增補未提及內容。',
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
  const nextTitle = typeof parsed.title === 'string' ? parsed.title.trim() : input.title;
  const nextContext =
    typeof parsed.contextNote === 'string' ? parsed.contextNote.trim() : input.contextNote;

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
      ? parsed.title.trim()
      : todo.title;
  const contextNote =
    typeof parsed.contextNote === 'string' ? parsed.contextNote.trim() : todo.contextNote;
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags.map((t) => String(t).trim()).filter(Boolean)
    : todo.tags;
  const icon = isNoteIconId(parsed.icon) ? parsed.icon : todo.icon;
  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : '已依語音指令調整內容';

  return {
    title,
    contextNote,
    tags,
    icon,
    summary,
  };
}
