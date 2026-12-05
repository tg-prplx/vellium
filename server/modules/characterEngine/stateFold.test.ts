import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHARACTER_ENGINE_SETTINGS } from "../../../src/shared/characterEngineSettings.js";
import type { CeCharacterProfile, CeEvent } from "../../../src/shared/types/characterEngine.js";
import { DEFAULT_TRAITS } from "./personality.js";
const fixture = vi.hoisted(() => ({ events: [] as CeEvent[], tail: 10 }));
vi.mock("./repository.js", () => ({
  acceptedTail: vi.fn(() => ({ position: fixture.tail, createdAt: "2000-01-01T00:00:00Z" })),
  eventFingerprint: vi.fn(() => "fingerprint"), getSnapshot: vi.fn(() => null), putSnapshot: vi.fn(),
  listVisibleEvents: vi.fn((_scope, options: { kinds: string[]; uptoPosition?: number }) => fixture.events.filter((event) => options.kinds.includes(event.kind) && event.position <= (options.uptoPosition ?? Infinity)))
}));
import { acceptedTail, getSnapshot, listVisibleEvents, putSnapshot } from "./repository.js";
import { computeCharacterState } from "./stateFold.js";
const profile: CeCharacterProfile = { characterId: "alice", enabled: true, traits: DEFAULT_TRAITS, lockedTraits: [], subsystems: {}, baseline: {}, sensitivity: {}, inertia: 0.35, forgiveness: 0.5, thinSkin: 0.5, values: [], updatedAt: null };
const scope = { chatId: "chat", branchId: "branch", characterId: "alice" };
const engine = { ...DEFAULT_CHARACTER_ENGINE_SETTINGS, enabled: true, subsystems: { ...DEFAULT_CHARACTER_ENGINE_SETTINGS.subsystems, development: true } };
function event(kind: CeEvent["kind"], position: number, payload: Record<string, unknown>, patch: Partial<CeEvent> = {}): CeEvent {
  return { id: `event-${position}`, seq: position, characterId: "alice", kind, target: "", payload, reason: "", importance: 0.5, anchorMessageId: "accepted", position, reverted: false, createdAt: "", ...patch };
}
beforeEach(() => { fixture.events = []; fixture.tail = 10; vi.clearAllMocks(); });

describe("branch state fold", () => {
  it("uses accepted story positions, not elapsed wall time unless explicitly supplied", () => {
    fixture.events = [event("emotion", 10, { deltas: { anger: 1 }, intensity: 1 })];
    const initial = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice" });
    const repeated = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice" });
    expect(repeated.emotions).toEqual(initial.emotions);
    fixture.tail = 22;
    const later = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice" });
    expect(later.emotions.values.anger).toBeLessThan(initial.emotions.values.anger);
    expect(acceptedTail).toHaveBeenCalledWith(scope);
  });

  it("applies explicit story time and discards malformed numeric payloads", () => {
    fixture.events = [event("emotion", 10, { deltas: { sadness: "1", anger: 0.8 }, intensity: 1 })];
    const before = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice" });
    fixture.events.push(event("time", 10, { minutes: 120 }));
    const after = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice" });
    expect(after.emotions.values.anger).toBeLessThan(before.emotions.values.anger);
    expect(before.emotions.values.sadness).toBe(before.emotions.baseline.sadness);
  });

  it("supports absolute manual traits, frozen values, configurable drift and immutable locks", () => {
    fixture.events = [event("trait", 1, { deltas: { openness: 0.05, neuroticism: 0.05 }, evidence: 2 }), event("manual_trait", 2, { values: { openness: 0.65 } }), event("trait", 3, { deltas: { openness: -0.05 }, evidence: 2 })];
    const state = computeCharacterState(scope, { profile: { ...profile, lockedTraits: ["neuroticism"] }, engine: { ...engine, maxTraitDrift: 0.2 }, frozen: ["trait.openness"], name: "Alice" });
    expect(state.development.effective.openness).toBe(0.65);
    expect(state.development.effective.neuroticism).toBe(DEFAULT_TRAITS.neuroticism);
    const zeroRate = computeCharacterState(scope, { profile, engine: { ...engine, developmentRate: 0 }, frozen: [], name: "Alice" });
    expect(zeroRate.development.effective.neuroticism).toBe(DEFAULT_TRAITS.neuroticism + 0.05);
  });

  it("limits historical analysis to its accepted prefix without writing snapshots", () => {
    fixture.events = [event("emotion", 2, { deltas: { anger: 0.4 }, intensity: 1 }), event("manual_emotion", 8, { values: { anger: 1 } })];
    const historical = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice", uptoPosition: 4 });
    const current = computeCharacterState(scope, { profile, engine, frozen: [], name: "Alice" });
    expect(historical.emotions.values.anger).toBeLessThan(current.emotions.values.anger);
    expect(listVisibleEvents).toHaveBeenCalledWith(scope, expect.objectContaining({ uptoPosition: 4 }));
    expect(putSnapshot).not.toHaveBeenCalled();
  });

  it("does no repository or snapshot work when the global master is off", () => {
    computeCharacterState(scope, { profile, engine: { ...engine, enabled: false }, frozen: [], name: "Alice" });
    expect(acceptedTail).not.toHaveBeenCalled();
    expect(getSnapshot).not.toHaveBeenCalled();
    expect(listVisibleEvents).not.toHaveBeenCalled();
    expect(putSnapshot).not.toHaveBeenCalled();
  });

  it("does not fold a disabled subsystem while another is enabled", () => {
    fixture.events = [event("emotion", 1, { deltas: { anger: 1 }, intensity: 1 }), event("relationship", 2, { deltas: { trust: 1 }, target: "user", name: "Robin" }, { target: "user" })];
    const state = computeCharacterState(scope, { profile, engine, subsystems: { ...engine.subsystems, emotions: false }, frozen: [], name: "Alice" });
    expect(state.emotions.values).toEqual(state.emotions.baseline);
    expect(state.relationships[0].stable.trust).toBeGreaterThan(0.4);
  });
});
