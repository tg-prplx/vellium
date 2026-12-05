/* Small text helpers shared by retrieval, deduplication and context building. */

const STOP = new Set(["the", "and", "a", "an", "to", "of", "in", "on", "at", "for", "with", "is", "was", "are", "were", "be", "it", "that", "this",
  "he", "she", "they", "his", "her", "their", "you", "i", "me", "my", "we", "our", "as", "by", "from", "but", "or", "not", "so", "had", "has", "have",
  "и", "в", "на", "с", "что", "это", "не", "а", "но", "он", "она", "они", "я", "ты", "мы", "вы", "его", "её", "их", "по", "к", "из", "за", "у", "о"]);

export function tokens(text: string): string[] {
  const value = String(text || "").toLowerCase();
  const out = (value.match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((token) => !STOP.has(token) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(token));
  // CJK has no reliable whitespace boundaries; overlapping bigrams make
  // short Chinese/Japanese queries useful without a locale-specific tokenizer.
  for (const segment of value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) ?? []) {
    const chars = [...segment];
    if (chars.length === 1) out.push(chars[0]);
    else for (let i = 0; i < chars.length - 1; i += 1) out.push(chars[i] + chars[i + 1]);
  }
  return out;
}

export function tokenSet(text: string): Set<string> {
  return new Set(tokens(text));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const token of a) if (b.has(token)) inter += 1;
  return inter / (a.size + b.size - inter);
}

/** Share of `target` tokens present in `query`. */
export function coverage(query: Set<string>, target: Set<string>): number {
  if (!query.size || !target.size) return 0;
  let hit = 0;
  for (const token of target) if (query.has(token)) hit += 1;
  return hit / target.size;
}

/** Similar wording is not duplicate evidence if quantities or negation differ. */
export function isNearDuplicate(a: string, b: string, threshold = 0.85): boolean {
  const signature = (text: string) => {
    const lower = text.toLowerCase();
    return JSON.stringify([
      lower.match(/\d+(?:[.,]\d+)?/g) ?? [],
      lower.match(/(?<![\p{L}\p{N}])(?:no|not|never|cannot|without|не|нет|никогда|без)(?![\p{L}\p{N}])|n['’]t\b|[不没無无未別别勿]|ない|ません|なかった/gu) ?? []
    ]);
  };
  if (signature(a) !== signature(b)) return false;
  return normalizeEntity(a) === normalizeEntity(b) || jaccard(tokenSet(a), tokenSet(b)) >= threshold;
}
export function normalizeEntity(name: string): string {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Remove anything that looks like an internal identifier before text reaches a prompt. */
export function scrubIdentifiers(text: string): string {
  return String(text || "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
    .replace(/\[(?:m|M|B|G|mem|id)[-_]?\d+\]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function truncate(text: string, max: number): string {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}
