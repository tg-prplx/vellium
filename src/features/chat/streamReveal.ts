/// <reference lib="es2022.intl" />

export interface RevealRun {
  start: number;
  end: number;
  time: number;
}

export const REVEAL_MS = 330;
const MAX_WAIT_MS = 175;
const MAX_WORDS = 24;
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;

function* words(text: string, offset: number) {
  for (const token of text.matchAll(/\S+/gu)) {
    const start = offset + token.index!;
    const word = token[0];
    // Preserve punctuation and joined emoji. Use natural boundaries for
    // writing systems that don't usually separate words with whitespace.
    if (segmenter && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(word)) {
      for (const part of segmenter.segment(word)) {
        yield { start: start + part.index, end: start + part.index + part.segment.length };
      }
    } else {
      yield { start, end: start + word.length };
    }
  }
}

// One timeline per reply. A token can extend a word already in motion without
// starting it over. Only words that haven't started may be brought forward.
export function nextRevealRuns(previous: RevealRun[], previousText: string, text: string, now: number): RevealRun[] {
  const length = previousText.length;
  const end = text.trimEnd().length;
  if (end < length) return [];
  // Closing Markdown delimiters can move a word without changing the total
  // length. Never let a stale range wrap a space or part of the next word.
  const active = previous.filter(run => now - run.time < REVEAL_MS
    && text.startsWith(previousText.slice(run.start, run.end), run.start));
  if (end === length) return active;

  const offset = Math.max(0, end - 384, length - 48);
  for (const word of words(text.slice(offset, end), offset)) {
    if (word.end <= length || (offset && word.start === offset)) continue;
    if (word.start < length) {
      const last = active[active.length - 1];
      if (last?.start === word.start) active[active.length - 1] = { ...last, end: word.end };
    } else {
      active.push({ ...word, time: Infinity });
    }
  }

  const runs = active.slice(-MAX_WORDS);
  const first = runs.findIndex(run => run.time > now);
  if (first < 0) return runs;
  const lastTime = runs[first - 1]?.time ?? -Infinity;
  const start = Math.min(runs[first].time, Math.max(now, lastTime + 48));
  const spacing = Math.min(64, (now + MAX_WAIT_MS - start) / Math.max(1, runs.length - first - 1));
  return runs.map((run, i) => i < first ? run : { ...run, time: Math.min(run.time, start + (i - first) * spacing) });
}
