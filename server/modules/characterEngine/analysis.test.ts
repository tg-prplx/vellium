import { describe, expect, it } from "vitest";
import { CE_SUBSYSTEMS, type CeSubsystemFlags } from "../../../src/shared/types/characterEngine.js";
import { entityKey, normalizeAnalysis, type AnalysisInput } from "./analysis.js";

const flags = Object.fromEntries(CE_SUBSYSTEMS.map((key) => [key, true])) as CeSubsystemFlags;
const input: AnalysisInput = {
  characters: [{ id: "alice", name: "Alice", present: true, subsystems: flags, brief: "Reserved and slow to trust", notes: { memories: [{ ref: "M1", id: "old-memory", text: "A promise" }], beliefs: [{ ref: "B1", id: "old-belief", text: "A claim" }], goals: [{ ref: "G1", id: "old-goal", text: "A plan" }] } }],
  userName: "Robin", recent: [], fullSchema: true,
  messages: [{ ref: "m1", id: "first", role: "user", speaker: "Robin", content: "Robin and Morgan met Alice at the library.", position: 1 }, { ref: "m2", id: "last", role: "assistant", speaker: "Alice", content: "Alice promised to return the book.", position: 2 }]
};
const resolve = { userName: "Robin", participants: new Map([["alice", "alice"]]), minImportance: 0.2 };
const memory = { type: "episodic", content: "Robin met Alice.", importance: 0.6, source: ["m1", "m2"] };

function reply(entry: Record<string, unknown>, source = input) {
  return normalizeAnalysis({ characters: [{ name: "Alice", perceived: true, ...entry }] }, source, resolve).characters[0];
}

describe("character analysis boundary", () => {
  it("rejects malformed roots and requires explicit perception of a present character", () => {
    for (const raw of [null, [], 2, "characters", { characters: {} }]) expect(() => normalizeAnalysis(raw, input, resolve)).toThrow("characters array");
    expect(reply({ perceived: "true", memories: [memory] }).memories).toEqual([]);
    const absent = { ...input, characters: [{ ...input.characters[0], present: false }] };
    expect(reply({ memories: [memory] }, absent).perceived).toBe(false);
    expect(reply({ memories: [memory] }, absent).memories).toEqual([]);
    expect(normalizeAnalysis({ characters: [{ name: "Other", perceived: true, memories: [memory] }] }, input, resolve).characters).toEqual([]);
  });

  it("anchors to the latest valid source and never invents a fallback for bad IDs", () => {
    const result = reply({ memories: [memory, { ...memory, source: [] }, { ...memory, source: ["m1", "missing"] }, { ...memory, source: "not-an-id" }, { ...memory, source: undefined }] });
    expect(result.memories).toEqual([expect.objectContaining({ sourceMessageIds: ["first", "last"], anchorMessageId: "last" })]);
    expect(reply({ memories: [{ ...memory, contradicts: ["M1", "unknown"] }] }).memories[0].contradicts).toEqual(["old-memory"]);
  });

  it("drops invalid enums/numeric types and bounds oversized data", () => {
    const result = reply({
      memories: [{ ...memory, type: "unknown" }, { ...memory, importance: "1" }, { ...memory, importance: Infinity }, { ...memory, importance: NaN }, { ...memory, importance: undefined }, { ...memory, content: "x".repeat(5000), importance: 42, emotional_impact: -42, entities: [false, null, "Robin"] }],
      emotions: [{ deltas: { anger: "1", fear: true, valence: NaN, anxiety: Infinity, unknown: 1, sadness: 0.4 }, source: "m1" }],
      beliefs: [{ statement: "A claim", kind: "invented", source: ["m1"] }],
      goals: [{ title: "A plan", kind: "invented", horizon: "short", source: "m1" }]
    });
    expect(result.memories).toHaveLength(1);
    expect(result.memories[0]).toMatchObject({ importance: 1, emotionalImpact: -1, entities: ["Robin"] });
    expect(result.memories[0].content.length).toBeLessThanOrEqual(400);
    expect(result.emotions[0].deltas).toEqual({ sadness: 0.4 });
    expect(result.beliefs).toEqual([]);
    expect(result.goals).toEqual([]);
  });

  it("resolves only known participant IDs and evidenced NPC names", () => {
    const result = reply({ relationships: [
      { target: "char:unknown", deltas: { trust: 1 }, source: "m1" },
      { target: "Invented person", deltas: { trust: 1 }, source: "m1" },
      { target: "Alice", deltas: { trust: 1 }, source: "m1" },
      { target: "Morgan", deltas: { trust: 0.2, secret_dimension: 1 }, source: "m1" },
      { target: "Robin", deltas: { affection: 0.2 }, source: "m2" }
    ] });
    expect(result.relationships.map((relationship) => relationship.targetKey)).toEqual(["npc:morgan", "user"]);
    expect(result.relationships[0].deltas).toEqual({ trust: 0.2 });
    expect(entityKey("char:alice", resolve)?.key).toBe("char:alice");
    expect(entityKey("npc:unknown", resolve)).toBeNull();
  });

  it("never applies outputs from a disabled subsystem or unknown existing refs", () => {
    const disabled = { ...input, characters: [{ ...input.characters[0], subsystems: Object.fromEntries(CE_SUBSYSTEMS.map((key) => [key, false])) as CeSubsystemFlags }] };
    const result = reply({ memories: [memory], emotions: [{ deltas: { anger: 1 }, source: "m1" }], beliefs: [{ statement: "Claim", kind: "observed", source: ["m1"] }], goals: [{ title: "Plan", kind: "desire", horizon: "long", source: "m1" }] }, disabled);
    expect([result.memories, result.emotions, result.beliefs, result.goals]).toEqual([[], [], [], []]);
    expect(reply({ belief_updates: [{ ref: "missing", confidence_delta: 1, source: "m1" }], goal_updates: [{ ref: "missing", status: "completed", source: "m1" }] })).toMatchObject({ beliefUpdates: [], goalUpdates: [] });
  });
});
