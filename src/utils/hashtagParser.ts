const HASHTAG_REGEX = /[#＃]([^\s#＃,，.。;；]+)/g;

/**
 * 從文字中擷取不重複的 #標籤 名稱（不含 # 前綴）。
 */
export function extractHashtags(text: string): string[] {
  const matches = text.match(HASHTAG_REGEX);
  if (!matches) return [];
  const unique = new Set<string>();
  for (const m of matches) {
    const clean = m.replace(/^[#＃]/, '').trim();
    if (clean) unique.add(clean);
  }
  return Array.from(unique);
}

/**
 * 從文字中擷取 #標籤 並合併至既有標籤陣列（保留既有順序並去重）。
 */
export function mergeHashtags(existingTags: string[], text: string): string[] {
  const extracted = extractHashtags(text);
  if (extracted.length === 0) return [...existingTags];
  const merged = [...existingTags];
  for (const tag of extracted) {
    if (!merged.includes(tag)) {
      merged.push(tag);
    }
  }
  return merged;
}
