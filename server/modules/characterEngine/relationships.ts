import {
  CE_RELATIONSHIP_DIMENSIONS,
  type CeRelationshipDimension,
  type CeRelationshipVector,
  type CeTraitVector
} from "../../../src/shared/types/characterEngine.js";

/*
 * Directed relationships. Every event moves a fast "momentary" reaction layer
 * and, much more slowly, a stable layer built from accumulated experience.
 * Trust in particular is quick to lose and slow to rebuild.
 */

export const DEFAULT_RELATIONSHIP: CeRelationshipVector = {
  trust: 0.4, affection: 0.3, attachment: 0.1, respect: 0.5, attraction: 0.1, comfort: 0.3,
  familiarity: 0.05, resentment: 0, suspicion: 0.15, fear: 0, loyalty: 0.15, rivalry: 0
};

const MOMENTARY_HALF_LIFE = 8;
const MAX_STABLE_STEP = 0.12;

export interface RelationshipRecord {
  target: string;
  name: string;
  stable: CeRelationshipVector;
  momentary: CeRelationshipVector;
  interactions: number;
  lastInterpretation: string;
}

export interface RelationshipContext {
  traits: CeTraitVector;
  forgiveness: number;
  thinSkin: number;
  frozen?: Set<string>;
}

function clamp(value: number, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, Number.isFinite(value) ? value : 0));
}

function zero(): CeRelationshipVector {
  return Object.fromEntries(CE_RELATIONSHIP_DIMENSIONS.map((key) => [key, 0])) as CeRelationshipVector;
}

export function newRelationship(target: string, name: string, initial: Partial<CeRelationshipVector> = {}): RelationshipRecord {
  const stable = { ...DEFAULT_RELATIONSHIP };
  for (const key of CE_RELATIONSHIP_DIMENSIONS) {
    if (typeof initial[key] === "number") stable[key] = clamp(initial[key] as number);
  }
  return { target, name, stable, momentary: zero(), interactions: 0, lastInterpretation: "" };
}

/** Learning rate for the stable layer, by dimension and direction. */
export function stableRate(dim: CeRelationshipDimension, positive: boolean, rel: CeRelationshipVector, ctx: RelationshipContext): number {
  const { traits } = ctx;
  switch (dim) {
    case "trust":
      return positive
        // Rebuilding trust needs familiarity and is blocked by resentment and suspicion.
        ? 0.12 * (1 - 0.8 * rel.resentment) * (1 - 0.6 * rel.suspicion) * (0.35 + 0.65 * Math.min(1, rel.familiarity * 2))
        : 0.5 * (0.8 + traits.neuroticism * 0.4);
    case "resentment":
      return positive ? 0.35 * (0.7 + ctx.thinSkin * 0.6) : 0.08 * (0.4 + ctx.forgiveness);
    case "suspicion":
      return positive ? 0.3 * (0.8 + traits.neuroticism * 0.4) : 0.12;
    case "affection":
      return positive ? 0.2 * (0.8 + traits.agreeableness * 0.4) * (1 - 0.5 * rel.resentment) : 0.22;
    case "familiarity":
      return positive ? 0.18 : 0.02;
    case "attachment":
    case "loyalty":
      return positive ? 0.12 : 0.18;
    case "fear":
      return positive ? 0.35 : 0.1;
    default:
      return 0.2;
  }
}

/** Apply one interpreted interaction. `importance` scales how much it teaches. */
export function applyRelationshipEvent(record: RelationshipRecord, deltas: Partial<CeRelationshipVector>, importance: number, interpretation: string, ctx: RelationshipContext): RelationshipRecord {
  const frozen = ctx.frozen ?? new Set<string>();
  const stable = { ...record.stable };
  const momentary = { ...record.momentary };
  const weight = 0.4 + 0.6 * clamp(importance);
  for (const dim of CE_RELATIONSHIP_DIMENSIONS) {
    const raw = deltas[dim];
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw === 0) continue;
    if (frozen.has(`relationship.${record.target}.${dim}`)) continue;
    const d = clamp(raw, -1, 1);
    momentary[dim] = clamp(momentary[dim] + d * 0.8, -1, 1);
    const step = d * stableRate(dim, d > 0, stable, ctx) * weight;
    stable[dim] = clamp(stable[dim] + Math.max(-MAX_STABLE_STEP, Math.min(MAX_STABLE_STEP, step)));
  }
  if (!frozen.has(`relationship.${record.target}.familiarity`)) {
    stable.familiarity = clamp(stable.familiarity + 0.01 * (1 - stable.familiarity));
  }
  return { ...record, stable, momentary, interactions: record.interactions + 1, lastInterpretation: interpretation || record.lastInterpretation };
}

/** Momentary reactions fade quickly; resentment fades only as fast as the character forgives. */
export function decayRelationship(record: RelationshipRecord, dt: number, ctx: RelationshipContext): RelationshipRecord {
  if (!Number.isFinite(dt) || !(dt > 0)) return record;
  const frozen = ctx.frozen ?? new Set<string>();
  const momentary = { ...record.momentary };
  const factor = Math.exp(-Math.LN2 * dt / MOMENTARY_HALF_LIFE);
  for (const dim of CE_RELATIONSHIP_DIMENSIONS) {
    if (!frozen.has(`relationship.${record.target}.${dim}`)) momentary[dim] *= factor;
  }
  const stable = { ...record.stable };
  if (!frozen.has(`relationship.${record.target}.resentment`)) {
    const halfLife = 400 + (1 - clamp(ctx.forgiveness)) * 4000;
    stable.resentment *= Math.exp(-Math.LN2 * dt / halfLife);
  }
  return { ...record, momentary, stable };
}

export function setRelationshipValues(record: RelationshipRecord, values: Partial<CeRelationshipVector>): RelationshipRecord {
  const stable = { ...record.stable };
  const momentary = { ...record.momentary };
  for (const dim of CE_RELATIONSHIP_DIMENSIONS) {
    const value = values[dim];
    if (typeof value === "number" && Number.isFinite(value)) {
      stable[dim] = clamp(value);
      momentary[dim] = 0;
    }
  }
  return { ...record, stable, momentary };
}

export function effectiveRelationship(record: RelationshipRecord): CeRelationshipVector {
  const out = zero();
  for (const dim of CE_RELATIONSHIP_DIMENSIONS) out[dim] = clamp(record.stable[dim] + record.momentary[dim] * 0.5);
  return out;
}

function level(value: number, high: string, mid: string, low?: string): string | null {
  if (value >= 0.72) return high;
  if (value >= 0.5) return mid;
  if (low && value <= 0.18) return low;
  return null;
}

/** Natural-language summary of how the character sees the target; no numbers. */
export function describeRelationship(record: RelationshipRecord): string {
  const r = effectiveRelationship(record);
  const parts = [
    level(r.trust, "deep trust", "growing trust", "little trust"),
    level(r.affection, "strong affection", "warmth"),
    level(r.attachment, "real attachment", "some attachment"),
    level(r.respect, "high respect", "respect", "little respect"),
    level(r.attraction, "strong attraction", "some attraction"),
    level(r.comfort, "at ease around them", "fairly comfortable"),
    level(r.loyalty, "fiercely loyal", "loyal"),
    level(r.resentment, "deep resentment", "lingering resentment"),
    level(r.suspicion, "strong suspicion", "wariness"),
    level(r.fear, "afraid of them", "uneasy around them"),
    level(r.rivalry, "intense rivalry", "competitive")
  ].filter((item): item is string => Boolean(item));
  if (r.familiarity < 0.15) parts.unshift("barely knows them");
  else if (r.familiarity > 0.7) parts.unshift("knows them well");
  const conflicted = (r.affection >= 0.5 || r.attachment >= 0.5) && (r.resentment >= 0.4 || r.suspicion >= 0.5);
  if (conflicted) parts.push("conflicted about them");
  const recent = Object.entries(record.momentary).filter(([, value]) => Math.abs(value) >= 0.25)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 2)
    .map(([dim, value]) => `${value > 0 ? "more" : "less"} ${dim} than usual right now`);
  return [...parts, ...recent].join(", ") || "neutral";
}
