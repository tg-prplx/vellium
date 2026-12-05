import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHARACTER_ENGINE_SETTINGS } from "../../../src/shared/characterEngineSettings.js";
import type { CeMemory } from "../../../src/shared/types/characterEngine.js";
import type * as HelperModel from "./model.js";
const fixture = vi.hoisted(() => ({ memories: [] as CeMemory[], writes: [] as Array<{ kind: string; input: Record<string, unknown> }>, beforeTransaction: undefined as (() => void) | undefined }));
vi.mock("../../db.js", () => ({ db: { transaction: (run: () => void) => () => { fixture.beforeTransaction?.(); return run(); } }, isLocalhostUrl: () => true }));
vi.mock("./model.js", async (original) => ({ ...await original<typeof HelperModel>(), callHelperJson: vi.fn() }));
vi.mock("./embeddings.js", () => ({ embeddingModelKey: () => null, ensureVectors: vi.fn(), cosine: () => 1 }));
vi.mock("./repository.js", () => ({
  contentHash: (text: string) => text,
  listVisibleMemories: vi.fn(() => fixture.memories.filter((memory) => memory.status === "active" || memory.status === "contested")),
  countVisibleMemories: () => fixture.memories.filter((memory) => memory.status === "active" || memory.status === "contested").length,
  listBeliefs: vi.fn(() => []), listGoals: vi.fn(() => []),
  insertMemory: vi.fn((_scope, input: Record<string, unknown>) => { const created = { ...fixture.memories[0], ...input, id: `created-${fixture.writes.length}` } as CeMemory; fixture.memories.push(created); fixture.writes.push({ kind: "memory", input }); return created; }),
  insertEvent: vi.fn((_scope, input: Record<string, unknown>) => { fixture.writes.push({ kind: "event", input }); return "event"; }),
  insertGoal: vi.fn((_scope, input: Record<string, unknown>) => { fixture.writes.push({ kind: "goal", input }); return "goal"; }),
  setMemoryStatus: vi.fn((ids: string[], status: CeMemory["status"]) => { for (const memory of fixture.memories) if (ids.includes(memory.id)) memory.status = status; })
}));
import { callHelperJson } from "./model.js";
import { listBeliefs, listGoals, listVisibleMemories } from "./repository.js";
import { runMemoryUpkeep, selectForgetting } from "./consolidation.js";
import { runReflection } from "./reflection.js";

function memory(id: string, patch: Partial<CeMemory> = {}): CeMemory {
  return { id, chatId: "chat", branchId: "branch", characterId: "alice", content: `Robin returned Alice's ${id === "a" ? "red book" : "green notebook"} at the library`, type: "episodic", importance: 0.6, emotionalImpact: 0.2, confidence: 0.9, entities: ["Robin"], tags: [], sourceMessageIds: [`source-${id}`], sourceMemoryIds: [], contradicts: [], anchorMessageId: `source-${id}`, position: id === "a" ? 1 : 2, sceneLabel: "library", createdAt: "", updatedAt: "", lastRecalledAt: null, recallCount: 0, pinned: false, status: "active", origin: "analysis", consolidatedInto: null, resolved: false, ...patch };
}
const engine = { ...DEFAULT_CHARACTER_ENGINE_SETTINGS, enabled: true, memoryCapacity: 2, consolidationEnabled: true, consolidationMinAgeMessages: 24, subsystems: { ...DEFAULT_CHARACTER_ENGINE_SETTINGS.subsystems, development: true } };
const scope = { chatId: "chat", branchId: "branch", characterId: "alice" };
const upkeep = { scope, name: "Alice", settings: {}, engine, tailPosition: 100, llm: true };
const reflection = { scope, name: "Alice", userName: "Robin", settings: {}, engine, subsystems: engine.subsystems, state: null, resolve: { userName: "Robin", participants: new Map([["alice", "alice"]]), minImportance: 0.2 }, sinceMessageIds: new Set(["source-a", "source-b"]), fallbackAnchor: { id: "source-b", position: 2 } };
beforeEach(() => { fixture.memories = [memory("a"), memory("b")]; fixture.writes = []; fixture.beforeTransaction = undefined; vi.clearAllMocks(); vi.mocked(callHelperJson).mockResolvedValue({ insights: [], merged: [] }); });

describe("reflection evidence and cancellation", () => {
  it("discards stale helper results before writing and validates again inside transaction", async () => {
    let current = true;
    vi.mocked(callHelperJson).mockImplementation(async () => { current = false; return { insights: [{ content: "Robin is reliable", sources: ["M1", "M2"] }] }; });
    await expect(runReflection({ ...reflection, isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
    expect(fixture.writes).toEqual([]);
    current = true;
    vi.mocked(callHelperJson).mockImplementation(async () => { fixture.beforeTransaction = () => { current = false; }; return { insights: [{ content: "Robin is reliable", sources: ["M1"] }] }; });
    await expect(runReflection({ ...reflection, isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
    expect(fixture.writes).toEqual([]);
  });

  it("does not reinforce old reflections or accept repeated/unknown evidence as development", async () => {
    vi.mocked(callHelperJson).mockResolvedValue({ insights: [{ content: "Invented", sources: ["M1", "unknown"] }], trait_proposals: [{ trait: "openness", delta: 0.05, evidence: ["M1", "M1"] }], development_note: "Changed" });
    await runReflection(reflection);
    expect(fixture.writes).toEqual([]);
    fixture.memories = [memory("a", { type: "reflective" }), memory("b", { type: "reflective" })];
    await runReflection(reflection);
    expect(callHelperJson).toHaveBeenCalledTimes(1);
  });

  it("requires independent source messages and honors trait/relationship locks before event writes", async () => {
    vi.mocked(callHelperJson).mockResolvedValue({ insights: [], trait_proposals: [{ trait: "openness", delta: 0.05, evidence: ["M1", "M2"] }], relationship_shifts: [{ target: "Robin", deltas: { trust: 0.3 }, sources: ["M1"] }] });
    await runReflection({ ...reflection, lockedTraits: ["openness"], frozen: ["relationship.user.trust"] });
    expect(fixture.writes).toEqual([]);
    fixture.memories[1].sourceMessageIds = ["source-a"];
    await runReflection({ ...reflection, subsystems: { ...engine.subsystems, relationships: false } });
    expect(fixture.writes).toEqual([]);
  });

  it("gates disabled reflection or memory before reads, calls and writes", async () => {
    await runReflection({ ...reflection, subsystems: { ...engine.subsystems, memory: false } });
    await runReflection({ ...reflection, subsystems: { ...engine.subsystems, reflection: false, development: false } });
    expect(listVisibleMemories).not.toHaveBeenCalled();
    expect(callHelperJson).not.toHaveBeenCalled();
    expect(fixture.writes).toEqual([]);
  });

  it("reviews development independently without computing or writing reflection outputs", async () => {
    vi.mocked(callHelperJson).mockResolvedValue({
      insights: [{ content: "Must not become a reflective memory", sources: ["M1", "M2"] }],
      relationship_shifts: [{ target: "Robin", deltas: { trust: 0.3 }, sources: ["M1"] }],
      new_goals: [{ title: "Must not create a goal", kind: "desire", horizon: "long", sources: ["M1"] }],
      trait_proposals: [{ trait: "openness", delta: 0.05, evidence: ["M1", "M2"] }],
      development_note: "Repeated experience made Alice a little more open."
    });
    const result = await runReflection({ ...reflection, subsystems: { ...engine.subsystems, reflection: false } });
    expect(result).toEqual({ insights: 0, events: 2, goals: 0 });
    expect(fixture.writes.map((write) => write.input.kind)).toEqual(["trait", "trait_note"]);
    expect(fixture.writes[0].input.payload).toMatchObject({ deltas: { openness: 0.05 }, evidence: 2, rate: 1 });
    expect(listBeliefs).not.toHaveBeenCalled();
    expect(listGoals).not.toHaveBeenCalled();
  });
});

describe("memory upkeep", () => {
  it("preserves source evidence and importance when exact duplicates are folded without embeddings", async () => {
    fixture.memories[1].content = fixture.memories[0].content;
    const result = await runMemoryUpkeep({ ...upkeep, llm: false });
    expect(result.deduplicated).toBe(1);
    expect(fixture.writes[0].input).toMatchObject({ importance: 0.6, sourceMessageIds: ["source-a", "source-b"], sourceMemoryIds: ["a", "b"] });
    expect(fixture.memories.filter((memory) => memory.status === "active")).toHaveLength(1);
  });

  it("rejects malformed or repeated consolidation group refs and preserves contested claims", async () => {
    vi.mocked(callHelperJson).mockResolvedValue({ merged: [{ group: "garbage1", content: "Bad" }, { group: "C1", content: "Robin returned the book and notebook at the library" }, { group: "C1", content: "Repeated" }] });
    const result = await runMemoryUpkeep(upkeep);
    expect(result.merged).toBe(2);
    expect(fixture.writes).toHaveLength(1);
    const protectedMemory = memory("contested", { status: "contested", importance: 0.1 });
    expect(selectForgetting([protectedMemory, memory("low", { importance: 0.1 }), memory("pinned", { pinned: true })], 100, engine)).not.toContain("contested");
  });

  it("discards consolidation after an async history/settings change or transaction-boundary invalidation", async () => {
    let current = true;
    vi.mocked(callHelperJson).mockImplementation(async () => { current = false; return { merged: [{ group: "C1", content: "Stale summary" }] }; });
    await expect(runMemoryUpkeep({ ...upkeep, isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
    expect(fixture.writes).toEqual([]);
    current = true;
    vi.mocked(callHelperJson).mockImplementation(async () => { fixture.beforeTransaction = () => { current = false; }; return { merged: [{ group: "C1", content: "Stale summary" }] }; });
    await expect(runMemoryUpkeep({ ...upkeep, isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
    expect(fixture.writes).toEqual([]);
  });

  it("does not consolidate before minimum age, when disabled, or compute below capacity", async () => {
    await runMemoryUpkeep({ ...upkeep, engine: { ...engine, consolidationMinAgeMessages: 200 } });
    await runMemoryUpkeep({ ...upkeep, engine: { ...engine, consolidationEnabled: false } });
    await runMemoryUpkeep({ ...upkeep, engine: { ...engine, memoryCapacity: 100 } });
    expect(callHelperJson).not.toHaveBeenCalled();
    expect(fixture.writes).toEqual([]);
  });
});
