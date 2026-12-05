import { describe, expect, it } from "vitest";
import { CE_SUBSYSTEMS, type CeCharacterProfile, type CeSubsystemFlags } from "../../../src/shared/types/characterEngine.js";
import { estimateTokens } from "../../../src/shared/tokenEstimate.js";
import { applyEmotionEvent, colorWithMemories, decayEmotions, deriveBaseline, deriveSensitivity, initialEmotionState } from "./emotions.js";
import { accumulateTraitPressure, DEFAULT_TRAITS, effectiveTraits, traitDrift, zeroTraits } from "./personality.js";
import { applyRelationshipEvent, decayRelationship, newRelationship, setRelationshipValues } from "./relationships.js";
import { buildCharacterContext } from "./contextBuilder.js";
import { isNearDuplicate, tokenSet } from "./text.js";

const profile: CeCharacterProfile = { characterId: "alice", enabled: true, traits: DEFAULT_TRAITS, lockedTraits: [], subsystems: {}, baseline: {}, sensitivity: {}, inertia: 0.35, forgiveness: 0.5, thinSkin: 0.5, values: ["Keeps promises"], updatedAt: null };
const emotionContext = { sensitivity: deriveSensitivity(DEFAULT_TRAITS), globalSensitivity: 1, inertia: 0.35, thinSkin: 0.5 };
const relationshipContext = { traits: DEFAULT_TRAITS, forgiveness: 0.5, thinSkin: 0.5 };

describe("continuous character dynamics", () => {
  it("has real inertia, mixed feelings and zero-intensity neutrality", () => {
    const initial = initialEmotionState(deriveBaseline(DEFAULT_TRAITS));
    const event = { deltas: { happiness: 1, sadness: 1, anger: 1 }, intensity: 1 };
    const volatile = applyEmotionEvent(initial, event, { ...emotionContext, inertia: 0 });
    const steady = applyEmotionEvent(initial, event, { ...emotionContext, inertia: 1 });
    expect(volatile.state.values.happiness).toBeGreaterThan(initial.values.happiness);
    expect(volatile.state.values.sadness).toBeGreaterThan(initial.values.sadness);
    expect(steady.state.values.anger).toBeLessThan(volatile.state.values.anger);
    expect(applyEmotionEvent(initial, { ...event, intensity: 0 }, emotionContext).state).toEqual(initial);
    expect(Object.values(volatile.applied).reduce((sum, value) => sum + Math.abs(value), 0)).toBeLessThanOrEqual(0.9);
  });

  it("decays over story steps with different half lives and respects frozen values", () => {
    const initial = initialEmotionState(deriveBaseline(DEFAULT_TRAITS));
    const raised = { ...initial, values: { ...initial.values, anger: 0.8, affection: 0.8 } };
    const decayed = decayEmotions(raised, 12);
    expect(decayed.values.anger - initial.baseline.anger).toBeCloseTo((0.8 - initial.baseline.anger) / 2);
    expect(decayed.values.affection).toBeGreaterThan(decayed.values.anger);
    expect(decayEmotions(raised, 100, new Set(["emotion.anger"])).values.anger).toBe(0.8);
    expect(decayEmotions(raised, Infinity)).toBe(raised);
    expect(decayEmotions(raised, 0)).toBe(raised);
  });

  it("keeps recall coloring transient and bounded without changing stored mood", () => {
    const initial = initialEmotionState(deriveBaseline(DEFAULT_TRAITS));
    const colored = colorWithMemories(initial, [{ impact: -1, weight: 1 }, { impact: Infinity, weight: 1 }]);
    expect(colored.values.valence).toBeCloseTo(initial.values.valence - 0.12);
    expect(initial.values.valence).toBe(initial.baseline.valence);
    expect(colored.mood).toBe(initial.mood);
  });

  it("learns trust gradually, loses it faster, and freezes fast and stable layers", () => {
    const initial = newRelationship("user", "Robin");
    const gained = applyRelationshipEvent(initial, { trust: 1 }, 1, "Kept a promise", relationshipContext);
    const lost = applyRelationshipEvent(initial, { trust: -1 }, 1, "Betrayed trust", relationshipContext);
    expect(gained.stable.trust - initial.stable.trust).toBeLessThan(initial.stable.trust - lost.stable.trust);
    expect(Math.abs(lost.stable.trust - initial.stable.trust)).toBeLessThanOrEqual(0.12);
    const frozen = { ...relationshipContext, frozen: new Set(["relationship.user.trust"]) };
    expect(applyRelationshipEvent(gained, { trust: -1 }, 1, "", frozen).stable.trust).toBe(gained.stable.trust);
    expect(decayRelationship(gained, 80, frozen).momentary.trust).toBe(gained.momentary.trust);
    const manual = setRelationshipValues({ ...gained, momentary: { ...gained.momentary, affection: 0.5 } }, { trust: 0.9 });
    expect(manual.stable.trust).toBe(0.9);
    expect(manual.momentary.trust).toBe(0);
    expect(manual.momentary.affection).toBe(0.5);
  });

  it("bounds development, honors locks and configuration without rewriting the base", () => {
    const locked = new Set(["openness"] as const);
    let pressure = zeroTraits();
    for (let i = 0; i < 50; i += 1) pressure = accumulateTraitPressure(pressure, { openness: 1, agreeableness: -1 }, locked, 2, 0.1);
    const drift = traitDrift(pressure, locked, 0.1);
    expect(drift).toMatchObject({ openness: 0, agreeableness: -0.1 });
    expect(effectiveTraits(DEFAULT_TRAITS, drift).agreeableness).toBe(0.4);
    expect(DEFAULT_TRAITS.agreeableness).toBe(0.5);
    expect(accumulateTraitPressure(zeroTraits(), { neuroticism: 0.05 }, new Set(), 0)).toEqual(zeroTraits());
  });
});

describe("private context budget", () => {
  const flags = Object.fromEntries(CE_SUBSYSTEMS.map((key) => [key, true])) as CeSubsystemFlags;
  const base = { name: "Alice", userName: "Robin", state: null, profile, subsystems: flags, memories: [], beliefs: [], goals: [], sceneEntities: ["Robin"], queryText: "promise", budget: 120 };
  it("honors hard budgets including framing, multilingual text and invalid budgets", () => {
    for (const budget of [0, 1, 50, 100, 160, 300, NaN, Infinity]) {
      const built = buildCharacterContext({ ...base, budget, profile: { ...profile, values: ["約束を守る。".repeat(80)] } });
      expect(built.usedTokens).toBe(estimateTokens(built.text));
      expect(built.usedTokens).toBeLessThanOrEqual(Number.isFinite(budget) ? budget : 0);
    }
  });
  it("excludes disabled sections instead of leaking old memories, beliefs or goals", () => {
    const built = buildCharacterContext({ ...base, budget: 1000, subsystems: Object.fromEntries(CE_SUBSYSTEMS.map((key) => [key, false])) as CeSubsystemFlags });
    expect(built).toMatchObject({ text: "", includedMemoryIds: [] });
  });
  it("distinguishes contradictions and quantities while matching CJK query fragments", () => {
    expect(isNearDuplicate("Robin did return the red book", "Robin did not return the red book")).toBe(false);
    expect(isNearDuplicate("Owes 12 coins", "Owes 20 coins")).toBe(false);
    expect(isNearDuplicate("Robin returned the red book.", "robin returned the red book")).toBe(true);
    expect(tokenSet("彼女は図書館で約束した").has("約束")).toBe(true);
    expect(tokenSet("图书馆里的秘密").has("秘密")).toBe(true);
  });
});
