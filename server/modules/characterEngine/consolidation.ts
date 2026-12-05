import { db } from "../../db.js";
import type { CeMemory, CharacterEngineSettings } from "../../../src/shared/types/characterEngine.js";
import { cosine, embeddingModelKey, ensureVectors } from "./embeddings.js";
import { callHelperJson } from "./model.js";
import { contentHash, insertMemory, listVisibleMemories, setMemoryStatus, type Scope } from "./repository.js";
import { jaccard, normalizeEntity, tokenSet, truncate } from "./text.js";

/*
 * Memory upkeep that runs in the background after analysis:
 * 1. near-identical settled memories collapse into the stronger one;
 * 2. when the store is close to capacity, related settled memories are merged
 *    by the helper model (keeping links to every source and every unique detail);
 * 3. only then the weakest memories are archived (never deleted).
 * Nothing in the recent "settle window" is touched, so regenerating or editing
 * the latest turns can never collide with consolidation.
 */

const SETTLE_WINDOW = 30;

export function retentionScore(memory: CeMemory, tailPosition: number, halfLife: number): number {
  const recency = Math.exp(-Math.LN2 * Math.max(0, tailPosition - memory.position) / Math.max(10, halfLife));
  return 0.45 * memory.importance + 0.2 * Math.abs(memory.emotionalImpact) + 0.15 * Math.min(1, memory.recallCount / 5) + 0.2 * recency;
}

export function isProtected(memory: CeMemory, tailPosition: number): boolean {
  return memory.pinned
    || memory.importance >= 0.75
    || (memory.type === "prospective" && !memory.resolved)
    || (memory.type === "reflective" && memory.confidence >= 0.6)
    || memory.position > tailPosition - SETTLE_WINDOW;
}

/** Archive the weakest unprotected memories down to the target size. Returns archived IDs. */
export function selectForgetting(memories: CeMemory[], tailPosition: number, engine: CharacterEngineSettings): string[] {
  const target = Math.floor(engine.memoryCapacity * (0.9 - 0.2 * engine.forgettingRate));
  const excess = memories.length - target;
  if (memories.length <= engine.memoryCapacity || excess <= 0) return [];
  const halfLife = engine.recencyHalfLifeMessages * (1.5 - engine.forgettingRate);
  return memories
    .filter((memory) => !isProtected(memory, tailPosition))
    .map((memory) => ({ id: memory.id, score: retentionScore(memory, tailPosition, halfLife) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, excess)
    .map((item) => item.id);
}

function sharesEntity(a: CeMemory, b: CeMemory) {
  const set = new Set(a.entities.map(normalizeEntity));
  return b.entities.some((entity) => set.has(normalizeEntity(entity)));
}

export interface UpkeepResult { deduplicated: number; merged: number; archived: number }

export async function runMemoryUpkeep(params: {
  scope: Scope;
  name: string;
  settings: Record<string, unknown>;
  engine: CharacterEngineSettings;
  tailPosition: number;
  llm: boolean;
}): Promise<UpkeepResult> {
  const result: UpkeepResult = { deduplicated: 0, merged: 0, archived: 0 };
  let memories = listVisibleMemories(params.scope, ["active"]);
  if (memories.length <= params.engine.memoryCapacity * 0.85) return result;
  const settled = memories.filter((memory) => !memory.pinned && memory.position <= params.tailPosition - SETTLE_WINDOW && memory.type !== "prospective");

  // 1. Semantic duplicates (only when vectors are available; cached by content hash).
  if (embeddingModelKey(params.settings)) {
    try {
      const vectors = await ensureVectors(settled.map((memory) => ({ hash: contentHash(memory.content), text: memory.content })), params.settings);
      const absorbed = new Set<string>();
      for (let i = 0; i < settled.length; i += 1) {
        const a = settled[i];
        const va = vectors.get(contentHash(a.content));
        if (!va || absorbed.has(a.id)) continue;
        for (let j = i + 1; j < settled.length; j += 1) {
          const b = settled[j];
          const vb = vectors.get(contentHash(b.content));
          if (!vb || absorbed.has(b.id) || a.type !== b.type || cosine(va, vb) < 0.93) continue;
          const [keep, drop] = a.importance >= b.importance ? [a, b] : [b, a];
          setMemoryStatus([drop.id], "consolidated", keep.id);
          absorbed.add(drop.id);
          result.deduplicated += 1;
        }
      }
    } catch {
      // Embeddings unavailable: lexical clustering below still applies.
    }
    memories = listVisibleMemories(params.scope, ["active"]);
  }

  // 2. Merge related settled memories with the helper model.
  if (params.llm && memories.length > params.engine.memoryCapacity * 0.85) {
    const pool = memories.filter((memory) => !memory.pinned && memory.position <= params.tailPosition - SETTLE_WINDOW
      && memory.type !== "prospective" && memory.type !== "reflective" && memory.importance < 0.85);
    const used = new Set<string>();
    const clusters: CeMemory[][] = [];
    for (const seed of pool.sort((a, b) => a.position - b.position)) {
      if (used.has(seed.id) || clusters.length >= 5) continue;
      const words = tokenSet(seed.content);
      const group = [seed, ...pool.filter((other) => other.id !== seed.id && !used.has(other.id) && other.type === seed.type
        && sharesEntity(seed, other) && jaccard(words, tokenSet(other.content)) >= 0.3)].slice(0, 5);
      if (group.length < 2) continue;
      group.forEach((memory) => used.add(memory.id));
      clusters.push(group);
    }
    if (clusters.length) {
      const user = clusters.map((group, index) => `[C${index + 1}]\n${group.map((memory) => `- ${truncate(memory.content, 300)}`).join("\n")}`).join("\n\n");
      const raw = await callHelperJson({
        settings: params.settings, engine: params.engine, schemaName: "memory_consolidation",
        system: `Memory consolidation task for ${params.name}. Merge each group of related memories into ONE concise memory that keeps every distinct detail (names, places, promises, feelings, outcomes). Do not invent anything. Return ONLY JSON: {"merged":[{"group":"C1","content":"..."}]}.`,
        user,
        schema: { type: "object", properties: { merged: { type: "array", items: { type: "object", properties: { group: { type: "string" }, content: { type: "string" } }, required: ["group", "content"] } } }, required: ["merged"] },
        maxTokens: 900
      });
      const merged = Array.isArray(raw.merged) ? raw.merged : [];
      db.transaction(() => {
        for (const item of merged) {
          const entry = item && typeof item === "object" ? item as Record<string, unknown> : {};
          const index = Number(String(entry.group || "").replace(/\D/g, "")) - 1;
          const group = clusters[index];
          const content = typeof entry.content === "string" ? truncate(entry.content, 500) : "";
          if (!group || !content) continue;
          const latest = [...group].sort((a, b) => b.position - a.position)[0];
          const strongest = [...group].sort((a, b) => Math.abs(b.emotionalImpact) - Math.abs(a.emotionalImpact))[0];
          const created = insertMemory(params.scope, {
            type: group[0].type, content, origin: "consolidation",
            importance: Math.min(1, Math.max(...group.map((memory) => memory.importance)) + 0.03),
            emotionalImpact: strongest.emotionalImpact,
            confidence: Math.min(...group.map((memory) => memory.confidence)),
            entities: [...new Set(group.flatMap((memory) => memory.entities))].slice(0, 10),
            tags: [...new Set(group.flatMap((memory) => memory.tags))].slice(0, 10),
            sourceMessageIds: [...new Set(group.flatMap((memory) => memory.sourceMessageIds))],
            sourceMemoryIds: group.map((memory) => memory.id),
            anchorMessageId: latest.anchorMessageId, position: latest.position, sceneLabel: latest.sceneLabel
          });
          setMemoryStatus(group.map((memory) => memory.id), "consolidated", created.id);
          result.merged += group.length;
        }
      })();
      memories = listVisibleMemories(params.scope, ["active"]);
    }
  }

  // 3. Forget (archive) only what is still over capacity.
  const archive = selectForgetting(memories, params.tailPosition, params.engine);
  setMemoryStatus(archive, "archived");
  result.archived = archive.length;
  return result;
}
