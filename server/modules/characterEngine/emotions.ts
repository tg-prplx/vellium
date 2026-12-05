import {
  CE_CORE_DIMENSIONS,
  CE_EMOTIONS,
  type CeEmotionKey,
  type CeEmotionState,
  type CeEmotionVector,
  type CeRelationshipVector,
  type CeTraitVector
} from "../../../src/shared/types/characterEngine.js";

/*
 * Continuous emotional state. The analysis model only proposes deltas with a
 * reason and intensity; every number below is computed here so reactions stay
 * bounded, temperament-specific and reproducible.
 */

export const CE_EMOTION_KEYS: CeEmotionKey[] = [...CE_CORE_DIMENSIONS, ...CE_EMOTIONS];
const SIGNED = new Set<CeEmotionKey>(["valence", "dominance"]);
const NEGATIVE = new Set<CeEmotionKey>(["sadness", "anger", "fear", "anxiety", "jealousy", "embarrassment", "frustration", "loneliness", "boredom"]);

export const DEFAULT_EMOTION_BASELINE: CeEmotionVector = {
  valence: 0.1, arousal: 0.35, dominance: 0, energy: 0.6, stress: 0.2,
  happiness: 0.3, sadness: 0.05, anger: 0.03, fear: 0.03, anxiety: 0.1, affection: 0.2, jealousy: 0.02,
  embarrassment: 0.02, excitement: 0.15, frustration: 0.05, loneliness: 0.1, curiosity: 0.35, boredom: 0.1
};

/** Half-life in story messages. Embarrassment flares and fades, affection lingers. */
export const EMOTION_HALF_LIFE: Record<CeEmotionKey, number> = {
  valence: 30, arousal: 8, dominance: 25, energy: 40, stress: 30,
  happiness: 20, sadness: 40, anger: 12, fear: 10, anxiety: 24, affection: 80, jealousy: 30,
  embarrassment: 6, excitement: 10, frustration: 16, loneliness: 60, curiosity: 14, boredom: 12
};

/** How an emotion change spills into the core affect dimensions. */
const CROSS: Partial<Record<CeEmotionKey, Partial<Record<CeEmotionKey, number>>>> = {
  happiness: { valence: 0.5, arousal: 0.1, dominance: 0.1, stress: -0.2, energy: 0.1 },
  sadness: { valence: -0.5, arousal: -0.1, dominance: -0.1, energy: -0.2 },
  anger: { valence: -0.3, arousal: 0.4, dominance: 0.3, stress: 0.2 },
  fear: { valence: -0.4, arousal: 0.4, dominance: -0.4, stress: 0.3 },
  anxiety: { valence: -0.3, arousal: 0.3, dominance: -0.2, stress: 0.4 },
  affection: { valence: 0.3, stress: -0.1 },
  jealousy: { valence: -0.3, arousal: 0.2 },
  embarrassment: { valence: -0.2, arousal: 0.2, dominance: -0.3, stress: 0.1 },
  excitement: { valence: 0.3, arousal: 0.5, energy: 0.2 },
  frustration: { valence: -0.3, arousal: 0.2, stress: 0.3 },
  loneliness: { valence: -0.4 },
  curiosity: { valence: 0.1, arousal: 0.1 },
  boredom: { valence: -0.1, arousal: -0.3, energy: -0.2 }
};

export const MAX_EVENT_DELTA = 0.4;
export const MAX_EVENT_TOTAL = 0.9;
const TENSION_HALF_LIFE = 60;
const MOOD_HALF_LIFE = 60;

export function emotionRange(key: CeEmotionKey): [number, number] {
  return SIGNED.has(key) ? [-1, 1] : [0, 1];
}

export function clampEmotion(key: CeEmotionKey, value: number): number {
  const [lo, hi] = emotionRange(key);
  return Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : 0;
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

/** Temperament shifts the resting point: anxious people rest more anxious. */
export function deriveBaseline(traits: CeTraitVector, overrides: Partial<CeEmotionVector> = {}): CeEmotionVector {
  const n = traits.neuroticism - 0.5;
  const e = traits.extraversion - 0.5;
  const a = traits.agreeableness - 0.5;
  const o = traits.openness - 0.5;
  const base: CeEmotionVector = { ...DEFAULT_EMOTION_BASELINE };
  base.anxiety += n * 0.24;
  base.stress += n * 0.2;
  base.sadness += n * 0.06;
  base.valence += e * 0.14 - n * 0.16;
  base.happiness += e * 0.16;
  base.excitement += e * 0.14;
  base.energy += e * 0.16;
  base.loneliness -= e * 0.08;
  base.affection += a * 0.16;
  base.anger -= a * 0.03;
  base.curiosity += o * 0.3;
  base.boredom -= o * 0.08;
  for (const key of CE_EMOTION_KEYS) {
    const override = overrides[key];
    base[key] = clampEmotion(key, typeof override === "number" && Number.isFinite(override) ? override : base[key]);
  }
  return base;
}

/** Per-emotion reaction multipliers from temperament and explicit profile values. */
export function deriveSensitivity(traits: CeTraitVector, overrides: Partial<Record<CeEmotionKey, number>> = {}): Record<CeEmotionKey, number> {
  const out = {} as Record<CeEmotionKey, number>;
  for (const key of CE_EMOTION_KEYS) {
    let value = 1;
    if (NEGATIVE.has(key)) value *= 0.7 + traits.neuroticism * 0.6;
    if (key === "anger" || key === "frustration") value *= 1.3 - traits.agreeableness * 0.6;
    if (key === "happiness" || key === "excitement") value *= 0.8 + traits.extraversion * 0.4;
    if (key === "loneliness") value *= 0.7 + traits.extraversion * 0.6;
    if (key === "curiosity") value *= 0.7 + traits.openness * 0.6;
    if (key === "affection") value *= 0.8 + traits.agreeableness * 0.4;
    const override = overrides[key];
    if (typeof override === "number" && Number.isFinite(override)) value *= Math.max(0.2, Math.min(2.5, override));
    out[key] = Math.max(0.15, Math.min(3, value));
  }
  return out;
}

export function initialEmotionState(baseline: CeEmotionVector): CeEmotionState {
  return { values: { ...baseline }, baseline: { ...baseline }, tension: 0, mood: baseline.valence };
}

/** Exponential return to baseline over `dt` story messages; frozen keys hold. */
export function decayEmotions(state: CeEmotionState, dt: number, frozen: Set<string> = new Set()): CeEmotionState {
  if (!Number.isFinite(dt) || !(dt > 0)) return state;
  const values = { ...state.values };
  const tension = state.tension * Math.exp(-Math.LN2 * dt / TENSION_HALF_LIFE);
  for (const key of CE_EMOTION_KEYS) {
    if (frozen.has(`emotion.${key}`)) continue;
    let target = state.baseline[key];
    // Unresolved tension keeps stress and anxiety elevated above their rest point.
    if (key === "stress") target += tension * 0.25;
    if (key === "anxiety") target += tension * 0.15;
    target = clampEmotion(key, target);
    values[key] = clampEmotion(key, target + (values[key] - target) * Math.exp(-Math.LN2 * dt / EMOTION_HALF_LIFE[key]));
  }
  const moodFactor = 1 - Math.exp(-Math.LN2 * dt / MOOD_HALF_LIFE);
  return { ...state, values, tension, mood: state.mood + (values.valence - state.mood) * moodFactor };
}

export interface EmotionEventInput {
  deltas: Partial<Record<CeEmotionKey, number>>;
  intensity: number;
  tags?: string[];
}

export interface EmotionContext {
  sensitivity: Record<CeEmotionKey, number>;
  globalSensitivity: number;
  inertia: number;
  thinSkin: number;
  /** The character's relationship with whoever caused the event, if known. */
  relationship?: CeRelationshipVector | null;
  frozen?: Set<string>;
}

function relationshipModifier(key: CeEmotionKey, delta: number, rel?: CeRelationshipVector | null): number {
  if (!rel) return 1;
  if (delta < 0) {
    // Losing warmth toward someone trusted is slower than toward a stranger.
    if (key === "affection") return Math.max(0.3, 1 - rel.trust * 0.4 - rel.loyalty * 0.2);
    return 1;
  }
  switch (key) {
    case "anger": return Math.max(0.3, 1 + rel.resentment * 0.6 + rel.rivalry * 0.3 - rel.affection * 0.3 - rel.trust * 0.2);
    case "sadness": return 1 + rel.attachment * 0.6 + rel.affection * 0.2;
    case "fear": return 1 + rel.fear * 0.6 + rel.suspicion * 0.2;
    case "anxiety": return 1 + rel.suspicion * 0.3 + rel.attachment * 0.2;
    case "jealousy": return 1 + rel.attachment * 0.5 + rel.attraction * 0.4;
    case "affection": return Math.max(0.25, 0.5 + rel.trust * 0.4 + rel.affection * 0.4 - rel.resentment * 0.4);
    case "happiness": return 1 + rel.affection * 0.3;
    case "embarrassment": return 1 + rel.attraction * 0.4 + rel.respect * 0.2;
    default: return 1;
  }
}

/**
 * Apply one emotional event. Deltas scale linearly with intensity (a zero
 * intensity event has no effect), temperament, relationship and tension, then
 * are capped per key and event and saturate softly near the bounds.
 */
export function applyEmotionEvent(state: CeEmotionState, event: EmotionEventInput, ctx: EmotionContext): { state: CeEmotionState; applied: Partial<Record<CeEmotionKey, number>> } {
  const frozen = ctx.frozen ?? new Set<string>();
  const intensity = clamp01(event.intensity);
  const tags = new Set((event.tags || []).map((tag) => tag.toLowerCase()));
  const lightHearted = tags.has("teasing") || tags.has("joke") || tags.has("insult") || tags.has("criticism");
  const proposed: Array<[CeEmotionKey, number]> = [];
  for (const key of CE_EMOTION_KEYS) {
    const raw = event.deltas[key];
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw === 0 || frozen.has(`emotion.${key}`)) continue;
    const d = Math.max(-1, Math.min(1, raw));
    let eff = d * intensity;
    eff *= (ctx.sensitivity[key] ?? 1) * ctx.globalSensitivity;
    eff *= relationshipModifier(key, d, ctx.relationship);
    if (d > 0 && NEGATIVE.has(key)) eff *= 1 + state.tension * 0.5;
    // Thick-skinned characters shrug off teasing; thin-skinned ones take it to heart.
    if (lightHearted && d > 0 && (key === "anger" || key === "sadness" || key === "embarrassment" || key === "frustration")) {
      eff *= 0.4 + Math.max(0, Math.min(1, ctx.thinSkin)) * 1.2;
    }
    proposed.push([key, Math.max(-MAX_EVENT_DELTA, Math.min(MAX_EVENT_DELTA, eff))]);
  }
  const total = proposed.reduce((sum, [, value]) => sum + Math.abs(value), 0);
  const scale = (total > MAX_EVENT_TOTAL ? MAX_EVENT_TOTAL / total : 1) * (1 - clamp01(ctx.inertia) * 0.6);
  const values = { ...state.values };
  const applied: Partial<Record<CeEmotionKey, number>> = {};
  let tension = state.tension;
  for (const [key, rawEff] of proposed) {
    const eff = rawEff * scale;
    const [lo, hi] = emotionRange(key);
    const before = values[key];
    const room = eff > 0 ? (hi - before) / (hi - lo) : (before - lo) / (hi - lo);
    const next = clampEmotion(key, before + eff * (0.35 + 0.65 * room));
    values[key] = next;
    const change = next - before;
    applied[key] = change;
    for (const [dimension, weight] of Object.entries(CROSS[key] || {}) as Array<[CeEmotionKey, number]>) {
      if (frozen.has(`emotion.${dimension}`) || event.deltas[dimension] !== undefined) continue;
      values[dimension] = clampEmotion(dimension, values[dimension] + change * weight);
    }
    if (change > 0 && (key === "anger" || key === "fear" || key === "anxiety" || key === "frustration")) tension += change * 0.5;
    if (change > 0 && (key === "happiness" || key === "affection")) tension -= change * 0.3;
  }
  return { state: { ...state, values, tension: clamp01(tension) }, applied };
}

/** Set values directly (manual edits); bypasses sensitivity but not ranges. */
export function setEmotionValues(state: CeEmotionState, values: Partial<Record<CeEmotionKey, number>>): CeEmotionState {
  const next = { ...state.values };
  for (const key of CE_EMOTION_KEYS) {
    const value = values[key];
    if (typeof value === "number" && Number.isFinite(value)) next[key] = clampEmotion(key, value);
  }
  return { ...state, values: next };
}

/** Transient colouring from recalled memories; never committed. */
export function colorWithMemories(state: CeEmotionState, impacts: Array<{ impact: number; weight: number }>): CeEmotionState {
  if (!impacts.length) return state;
  const usable = impacts.filter((item) => Number.isFinite(item.impact) && Number.isFinite(item.weight) && item.weight > 0);
  const weightSum = usable.reduce((sum, item) => sum + item.weight, 0);
  if (!weightSum) return state;
  const shift = usable.reduce((sum, item) => sum + Math.max(-1, Math.min(1, item.impact)) * item.weight, 0) / weightSum;
  const values = { ...state.values };
  values.valence = clampEmotion("valence", values.valence + shift * 0.12);
  if (shift < 0) values.sadness = clampEmotion("sadness", values.sadness - shift * 0.06);
  else values.happiness = clampEmotion("happiness", values.happiness + shift * 0.05);
  return { ...state, values };
}

const EMOTION_WORDS: Record<string, string> = {
  happiness: "happiness", sadness: "sadness", anger: "anger", fear: "fear", anxiety: "unease",
  affection: "warmth", jealousy: "jealousy", embarrassment: "embarrassment", excitement: "excitement",
  frustration: "frustration", loneliness: "loneliness", curiosity: "curiosity", boredom: "boredom"
};

function strengthWord(value: number): string {
  if (value >= 0.75) return "intense";
  if (value >= 0.55) return "strong";
  if (value >= 0.35) return "noticeable";
  return "faint";
}

/** Emotions notably above their resting point, strongest first. */
export function salientEmotions(state: CeEmotionState, limit = 4): Array<{ key: CeEmotionKey; value: number; elevation: number }> {
  return CE_EMOTIONS
    .map((key) => ({ key: key as CeEmotionKey, value: state.values[key], elevation: state.values[key] - state.baseline[key] }))
    .filter((item) => item.value >= 0.3 && (item.elevation >= 0.1 || item.value >= 0.55))
    .sort((a, b) => b.value + b.elevation - (a.value + a.elevation))
    .slice(0, limit);
}

/** Compact natural-language mood description with no numbers. */
export function describeEmotionState(state: CeEmotionState): string {
  const salient = salientEmotions(state);
  const parts: string[] = [];
  if (salient.length === 0) {
    parts.push(state.values.valence > 0.25 ? "settled and in good spirits" : state.values.valence < -0.2 ? "quietly low" : "fairly even-keeled");
  } else {
    const phrases = salient.map((item) => `${strengthWord(item.value)} ${EMOTION_WORDS[item.key]}`);
    const hasPositive = salient.some((item) => !NEGATIVE.has(item.key));
    const hasNegative = salient.some((item) => NEGATIVE.has(item.key));
    parts.push(hasPositive && hasNegative ? `mixed feelings: ${phrases.join(", ")} at the same time` : phrases.join(", "));
  }
  const v = state.values;
  if (v.energy < 0.3) parts.push("tired");
  else if (v.energy > 0.8) parts.push("full of energy");
  if (v.stress > 0.6) parts.push("under strain");
  if (state.tension > 0.45) parts.push("carrying unresolved tension");
  if (state.mood < -0.25 && v.valence > state.mood + 0.2) parts.push("though the underlying mood lately has been low");
  else if (state.mood > 0.35 && v.valence < state.mood - 0.25) parts.push("against a generally good mood lately");
  return parts.join("; ");
}
