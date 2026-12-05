import { CE_TRAITS, type CeTrait, type CeTraitVector } from "../../../src/shared/types/characterEngine.js";

/*
 * Personality development is a separate layer over the immutable card and
 * profile. Each accepted proposal moves a trait by at most MAX_STEP and the
 * total drift is capped, so one dramatic event can never rewrite a character.
 */

export const MAX_TRAIT_STEP = 0.05;
export const MAX_TRAIT_DRIFT = 0.25;
/** Proposals need this many supporting memories to count as repeated experience. */
export const MIN_TRAIT_EVIDENCE = 2;

export const DEFAULT_TRAITS: CeTraitVector = { openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 0.5, neuroticism: 0.5 };

function clamp(value: number, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, Number.isFinite(value) ? value : 0));
}

export function zeroTraits(): CeTraitVector {
  return Object.fromEntries(CE_TRAITS.map((key) => [key, 0])) as CeTraitVector;
}

export function normalizeTraits(raw: unknown, fallback: CeTraitVector = DEFAULT_TRAITS): CeTraitVector {
  const input = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const out = { ...fallback };
  for (const key of CE_TRAITS) {
    const value = input[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = clamp(value);
  }
  return out;
}

export function clampTraitStep(value: number): number {
  return Math.max(-MAX_TRAIT_STEP, Math.min(MAX_TRAIT_STEP, Number.isFinite(value) ? value : 0));
}

/** Accumulate accepted proposals into pressure; drift is capped and locked traits never move. */
export function accumulateTraitPressure(pressure: CeTraitVector, deltas: Partial<CeTraitVector>, locked: Set<CeTrait>, rate = 1, maxDrift = MAX_TRAIT_DRIFT): CeTraitVector {
  const next = { ...pressure };
  for (const key of CE_TRAITS) {
    if (locked.has(key)) continue;
    const step = typeof deltas[key] === "number" ? clampTraitStep(deltas[key] as number) * Math.max(0, Math.min(2, rate)) : 0;
    if (step) next[key] = Math.max(-maxDrift * 2, Math.min(maxDrift * 2, next[key] + step));
  }
  return next;
}

export function traitDrift(pressure: CeTraitVector, locked: Set<CeTrait>, maxDrift = MAX_TRAIT_DRIFT): CeTraitVector {
  const drift = zeroTraits();
  for (const key of CE_TRAITS) {
    drift[key] = locked.has(key) ? 0 : Math.max(-maxDrift, Math.min(maxDrift, pressure[key]));
  }
  return drift;
}

export function effectiveTraits(base: CeTraitVector, drift: CeTraitVector): CeTraitVector {
  const out = { ...base };
  for (const key of CE_TRAITS) out[key] = clamp(base[key] + drift[key]);
  return out;
}

const TRAIT_WORDS: Record<CeTrait, [string, string]> = {
  openness: ["more open to new experiences", "more set in their ways"],
  conscientiousness: ["more disciplined", "less careful about obligations"],
  extraversion: ["more outgoing", "more withdrawn"],
  agreeableness: ["softer and more accommodating", "harder and less accommodating"],
  neuroticism: ["more easily shaken", "steadier under pressure"]
};

/** Describe accumulated change, never the base temperament (the card already covers that). */
export function describeDrift(drift: CeTraitVector): string {
  return CE_TRAITS
    .filter((key) => Math.abs(drift[key]) >= 0.06)
    .sort((a, b) => Math.abs(drift[b]) - Math.abs(drift[a]))
    .map((key) => `${Math.abs(drift[key]) >= 0.16 ? "noticeably " : "slightly "}${TRAIT_WORDS[key][drift[key] > 0 ? 0 : 1]}`)
    .join(", ");
}

export function describeTemperament(traits: CeTraitVector): string {
  const words: string[] = [];
  if (traits.extraversion >= 0.7) words.push("outgoing"); else if (traits.extraversion <= 0.3) words.push("reserved");
  if (traits.agreeableness >= 0.7) words.push("warm-hearted"); else if (traits.agreeableness <= 0.3) words.push("blunt");
  if (traits.neuroticism >= 0.7) words.push("emotionally sensitive"); else if (traits.neuroticism <= 0.3) words.push("emotionally steady");
  if (traits.openness >= 0.7) words.push("curious"); else if (traits.openness <= 0.3) words.push("traditional");
  if (traits.conscientiousness >= 0.7) words.push("dependable"); else if (traits.conscientiousness <= 0.3) words.push("impulsive");
  return words.join(", ");
}
