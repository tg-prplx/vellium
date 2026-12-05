import type { CeMemory, CeRetrievalWeights } from "../../../src/shared/types/characterEngine.js";
import { ftsQuery } from "../../services/rag.js";
import { cosine, embedQuery, ensureVectors, type MemoryVector } from "./embeddings.js";
import { contentHash, lexicalMemoryCandidates, retrievalMemoryCandidates, type Scope } from "./repository.js";
import { assertCurrent } from "./model.js";
import { coverage, isNearDuplicate, jaccard, normalizeEntity, tokenSet } from "./text.js";

/*
 * Hybrid memory retrieval. Each feature is normalized to 0..1 and combined
 * with user-configurable weights (renormalized when a feature is unavailable,
 * e.g. no embedding model). Recency is only one weighted term, so important
 * old memories stay retrievable; pinned and unresolved memories get boosts.
 */

const MAX_SCORED = 256;

export interface ScoredMemory {
  memory: CeMemory;
  score: number;
  features: Record<string, number>;
  reasons: string[];
}

export interface ScoreInput {
  queryText: string;
  sceneEntities: string[];
  currentValence: number;
  tailPosition: number;
  recencyHalfLife: number;
  weights: CeRetrievalWeights;
  sceneLabel?: string;
  lexicalRanks?: Map<string, number>;
  semantic?: Map<string, number>;
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function entityMatch(memoryEntities: string[], scene: Set<string>): number {
  if (!memoryEntities.length || !scene.size) return 0;
  let hits = 0;
  for (const raw of memoryEntities) {
    const entity = normalizeEntity(raw);
    if (!entity) continue;
    for (const candidate of scene) {
      if (candidate === entity || candidate.includes(entity) || entity.includes(candidate)) { hits += 1; break; }
    }
  }
  return clamp01(hits / Math.min(memoryEntities.length, 3));
}

/** Pure scoring used by retrieval and covered directly by unit tests. */
export function scoreMemories(memories: CeMemory[], input: ScoreInput): ScoredMemory[] {
  const query = tokenSet(input.queryText);
  const scene = new Set(input.sceneEntities.map(normalizeEntity).filter(Boolean));
  const sceneTokens = tokenSet(input.sceneLabel || "");
  const ranks = [...(input.lexicalRanks?.values() ?? [])].filter((rank) => Number.isFinite(rank) && rank < 0);
  const bestRank = ranks.length ? Math.min(...ranks) : -1;
  const useSemantic = Boolean(input.semantic && [...input.semantic.values()].some(Number.isFinite));
  const weights = Object.fromEntries(Object.entries(input.weights).map(([key, weight]) => [key, Number.isFinite(weight) ? Math.max(0, weight) : 0]));
  if (!useSemantic) weights.semantic = 0;
  const weightSum = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;
  const halfLife = Number.isFinite(input.recencyHalfLife) ? Math.max(1, input.recencyHalfLife) : 1;

  return memories.map((memory) => {
    const words = tokenSet(memory.content + " " + memory.tags.join(" "));
    const rank = input.lexicalRanks?.get(memory.id);
    const bm25 = rank === undefined || !Number.isFinite(rank) || rank >= 0 ? 0 : clamp01(rank / bestRank);
    const overlap = coverage(words, query);
    const rawCos = input.semantic?.get(memory.id);
    const features: Record<string, number> = {
      semantic: rawCos === undefined ? 0 : clamp01((rawCos - 0.15) / 0.65),
      lexical: Math.max(bm25, clamp01(overlap * 1.4)),
      importance: clamp01(memory.importance),
      recency: Math.exp(-Math.LN2 * Math.max(0, input.tailPosition - memory.position) / halfLife),
      emotional: clamp01(Math.abs(memory.emotionalImpact) * (Math.sign(memory.emotionalImpact) === Math.sign(input.currentValence) ? 1 : 0.6)),
      entity: entityMatch(memory.entities, scene),
      scene: sceneTokens.size ? clamp01(jaccard(sceneTokens, tokenSet(memory.sceneLabel)) * 2) : 0,
      unresolved: !memory.resolved && (memory.type === "prospective" || memory.tags.some((tag) => /promise|conflict|debt|unfinished|plan/i.test(tag))) ? 1 : 0
    };
    let score = 0;
    for (const [key, value] of Object.entries(features)) score += (weights[key] ?? 0) * value;
    score /= weightSum;
    if (memory.pinned) score = 0.3 + score * 0.7;
    if (memory.status === "contested") score *= 0.85;
    const reasons: string[] = [];
    if (memory.pinned) reasons.push("pinned");
    if (features.semantic >= 0.5) reasons.push("semantic");
    if (features.lexical >= 0.4) reasons.push("keyword");
    if (features.importance >= 0.75) reasons.push("important");
    if (features.recency >= 0.6) reasons.push("recent");
    if (features.emotional >= 0.6) reasons.push("emotional");
    if (features.entity >= 0.5) reasons.push("entity");
    if (features.unresolved) reasons.push("unresolved");
    return { memory, score, features, reasons };
  }).sort((a, b) => b.score - a.score || Number(b.memory.pinned) - Number(a.memory.pinned) || a.memory.id.localeCompare(b.memory.id));
}

export interface SelectOptions {
  topK: number;
  promptMessageIds: Set<string>;
}

/** Choose memories: relevance gate, skip what the visible history already shows, keep variety. */
export function selectMemories(scored: ScoredMemory[], options: SelectOptions): { selected: ScoredMemory[]; skipped: Array<{ memoryId: string; reason: string }> } {
  const selected: ScoredMemory[] = [];
  const skipped: Array<{ memoryId: string; reason: string }> = [];
  const topK = Number.isFinite(options.topK) ? Math.max(0, Math.min(40, Math.floor(options.topK))) : 0;
  for (const item of scored) {
    if (selected.length >= topK) break;
    const { memory, features } = item;
    const relevance = Math.max(features.semantic, features.lexical, features.entity, features.scene);
    const distilled = memory.type === "reflective" || memory.type === "semantic" || memory.origin === "consolidation";
    if (!distilled && memory.sourceMessageIds.length > 0 && memory.sourceMessageIds.every((id) => options.promptMessageIds.has(id))) {
      skipped.push({ memoryId: memory.id, reason: "in_history" });
      continue;
    }
    if (!memory.pinned && relevance < 0.15 && !(features.importance >= 0.85) && !(features.unresolved && features.entity > 0)) {
      skipped.push({ memoryId: memory.id, reason: "low_relevance" });
      continue;
    }
    if (selected.some((other) => !memory.contradicts.includes(other.memory.id) && !other.memory.contradicts.includes(memory.id)
      && memory.status !== "contested" && other.memory.status !== "contested"
      && isNearDuplicate(other.memory.content, memory.content))) {
      skipped.push({ memoryId: memory.id, reason: "near_duplicate" });
      continue;
    }
    selected.push(item);
  }
  return { selected, skipped: skipped.slice(0, 40) };
}

export interface RetrieveInput extends Omit<ScoreInput, "lexicalRanks" | "semantic"> {
  scope: Scope;
  settings: Record<string, unknown>;
  topK: number;
  promptMessageIds: Set<string>;
  signal?: AbortSignal;
  isCurrent?: () => boolean;
}

export async function retrieveMemories(input: RetrieveInput) {
  assertCurrent(input);
  const timings: Record<string, number> = {};
  const work = { signal: input.signal, isCurrent: input.isCurrent, metrics: timings };
  let started = Date.now();
  const lexicalRanks = new Map(lexicalMemoryCandidates(input.scope, ftsQuery(input.queryText), 120).map((row) => [row.id, row.rank]));
  const all = retrievalMemoryCandidates(input.scope, [...lexicalRanks.keys()], MAX_SCORED);
  timings.lexicalMs = Date.now() - started;

  const semantic = new Map<string, number>();
  let semanticAvailable = false;
  if (all.length > 0 && input.weights.semantic > 0) {
    started = Date.now();
    try {
      const query = await embedQuery(input.queryText, input.settings, work);
      assertCurrent(input);
      if (query) {
        const vectors = await ensureVectors(all.map((memory) => ({ hash: contentHash(memory.content), text: memory.content })), input.settings, { ...work, dimension: query.vector.length, maxNew: 24 });
        assertCurrent(input);
        for (const memory of all) {
          const vector: MemoryVector | undefined = vectors.get(contentHash(memory.content));
          if (vector) semantic.set(memory.id, cosine(query, vector));
        }
        semanticAvailable = semantic.size > 0;
      }
    } catch (error) {
      assertCurrent(input);
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      // Semantic search is optional; lexical/entity/importance still rank memories.
    }
    timings.semanticMs = Date.now() - started;
  }
  assertCurrent(input);
  started = Date.now();
  const scored = scoreMemories(all, { ...input, lexicalRanks, semantic });
  const { selected, skipped } = selectMemories(scored, { topK: input.topK, promptMessageIds: input.promptMessageIds });
  timings.scoreMs = Date.now() - started;
  return { selected, skipped, semantic: semanticAvailable, timings, considered: all.length };
}
