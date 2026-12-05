import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CeMemory } from "../../../src/shared/types/characterEngine.js";

vi.mock("../../db.js", () => ({ isLocalhostUrl: () => true }));
vi.mock("../../services/rag.js", () => ({ ftsQuery: (text: string) => text }));
vi.mock("./repository.js", () => ({ contentHash: (text: string) => text, lexicalMemoryCandidates: vi.fn(), retrievalMemoryCandidates: vi.fn() }));
vi.mock("./embeddings.js", () => ({ cosine: vi.fn(), embedQuery: vi.fn(), ensureVectors: vi.fn() }));

import { embedQuery, ensureVectors } from "./embeddings.js";
import { lexicalMemoryCandidates, retrievalMemoryCandidates } from "./repository.js";
import { retrieveMemories, scoreMemories, selectMemories } from "./retrieval.js";

function memory(id: string, patch: Partial<CeMemory> = {}): CeMemory {
  return { id, chatId: "chat", branchId: "branch", characterId: "alice", content: "Robin returned the red book to Alice", type: "episodic", importance: 0.6, emotionalImpact: 0.2, confidence: 0.9, entities: ["Robin"], tags: [], sourceMessageIds: [id + "-source"], sourceMemoryIds: [], contradicts: [], anchorMessageId: id + "-source", position: 1, sceneLabel: "library", createdAt: "", updatedAt: "", lastRecalledAt: null, recallCount: 0, pinned: false, status: "active", origin: "analysis", consolidatedInto: null, resolved: false, ...patch };
}
const input = { queryText: "book", sceneEntities: ["Robin"], currentValence: 0.1, tailPosition: 10000, recencyHalfLife: 50, weights: { semantic: 0.4, lexical: 0.2, importance: 0.15, recency: 0.1, emotional: 0.05, entity: 0.05, scene: 0.025, unresolved: 0.025 } };

beforeEach(() => { vi.resetAllMocks(); vi.mocked(lexicalMemoryCandidates).mockReturnValue([]); vi.mocked(retrievalMemoryCandidates).mockReturnValue([]); vi.mocked(embedQuery).mockResolvedValue(null); });

describe("hybrid retrieval", () => {
  it("normalizes BM25, cosine and fallback weights without losing old significant memories", () => {
    const old = memory("old", { importance: 0.95, pinned: true });
    const recent = memory("recent", { content: "Small talk", entities: [], position: 9999, importance: 0.1 });
    const scored = scoreMemories([recent, old], { ...input, lexicalRanks: new Map([["old", -1e-12], ["recent", -2e-13]]), semantic: new Map([["old", 0.9], ["recent", -0.5]]) });
    expect(scored[0].memory.id).toBe("old");
    expect(scored[0].features.lexical).toBe(1);
    for (const item of scored) for (const feature of Object.values(item.features)) { expect(feature).toBeGreaterThanOrEqual(0); expect(feature).toBeLessThanOrEqual(1); }
    const fallback = scoreMemories([old], { ...input, semantic: undefined, weights: { ...input.weights, semantic: NaN } });
    expect(Number.isFinite(fallback[0].score)).toBe(true);
    expect(selectMemories(fallback, { topK: 2, promptMessageIds: new Set() }).selected.map((item) => item.memory.id)).toEqual(["old"]);
  });

  it("deduplicates equivalent wording but preserves contested and negated claims", () => {
    const memories = [memory("a"), memory("copy"), memory("contradiction", { content: "Robin did not return the red book to Alice", contradicts: ["a"], status: "contested" }), memory("negated", { content: "Robin never returned the red book to Alice" })];
    const scored = scoreMemories(memories, input);
    const result = selectMemories(scored, { topK: 8, promptMessageIds: new Set() });
    expect(result.selected.map((item) => item.memory.id).sort()).toEqual(["a", "contradiction", "negated"]);
    expect(result.skipped).toContainEqual({ memoryId: "copy", reason: "near_duplicate" });
  });

  it("omits visible raw history but retains distilled insights and important old knowledge", () => {
    const raw = memory("raw", { pinned: true, sourceMessageIds: ["in-prompt"] });
    const insight = memory("insight", { content: "Alice has come to trust Robin", type: "reflective", sourceMessageIds: ["in-prompt"] });
    const important = memory("important", { content: "A life changing event", entities: [], importance: 0.95 });
    const result = selectMemories(scoreMemories([raw, insight, important], input), { topK: 4, promptMessageIds: new Set(["in-prompt"]) });
    expect(result.skipped).toContainEqual({ memoryId: "raw", reason: "in_history" });
    expect(result.selected.map((item) => item.memory.id)).toContain("insight");
    expect(result.selected.map((item) => item.memory.id)).toContain("important");
    expect(selectMemories(scoreMemories([raw], input), { topK: NaN, promptMessageIds: new Set() }).selected).toEqual([]);
  });

  it("uses bounded scope candidates and degrades nonfatally when embeddings fail", async () => {
    vi.mocked(lexicalMemoryCandidates).mockReturnValue([{ id: "match", rank: -1 }]);
    vi.mocked(retrievalMemoryCandidates).mockReturnValue([memory("match")]);
    vi.mocked(embedQuery).mockRejectedValue(new Error("embedding model unavailable"));
    const scope = { chatId: "chat", branchId: "branch", characterId: "alice" };
    const result = await retrieveMemories({ ...input, scope, settings: {}, topK: 4, promptMessageIds: new Set() });
    expect(result.selected[0].memory.id).toBe("match");
    expect(result.semantic).toBe(false);
    expect(retrievalMemoryCandidates).toHaveBeenCalledWith(scope, ["match"], 256);
    expect(ensureVectors).not.toHaveBeenCalled();
  });

  it("skips semantic work with zero weight and discards results after invalidation", async () => {
    vi.mocked(retrievalMemoryCandidates).mockReturnValue([memory("match")]);
    const params = { ...input, scope: { chatId: "chat", branchId: "branch", characterId: "alice" }, settings: {}, topK: 4, promptMessageIds: new Set<string>() };
    await retrieveMemories({ ...params, weights: { ...input.weights, semantic: 0 } });
    expect(embedQuery).not.toHaveBeenCalled();
    let current = true;
    vi.mocked(embedQuery).mockImplementation(async () => { current = false; return null; });
    await expect(retrieveMemories({ ...params, isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
  });
});
