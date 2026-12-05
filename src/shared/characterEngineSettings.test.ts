import { describe, expect, it } from "vitest";
import { DEFAULT_CHARACTER_ENGINE_SETTINGS, normalizeCharacterEngineSettings } from "./characterEngineSettings";

describe("character engine settings", () => {
  it("requires an explicit boolean opt-in for the master switch", () => {
    expect(normalizeCharacterEngineSettings(undefined).enabled).toBe(false);
    expect(normalizeCharacterEngineSettings({ enabled: "true" }).enabled).toBe(false);
    expect(normalizeCharacterEngineSettings({ enabled: true }).enabled).toBe(true);
  });

  it("merges a partial edit without losing subsystem restrictions or hybrid weights", () => {
    const current = normalizeCharacterEngineSettings({
      enabled: true, mode: "advanced", memoryCapacity: 900,
      subsystems: { memory: false, development: true },
      weights: { semantic: 0.9, recency: 0 }
    });
    const next = normalizeCharacterEngineSettings({
      emotionSensitivity: 1.4, subsystems: { goals: false }, weights: { lexical: 0.6 }
    }, current);
    expect(next).toMatchObject({ enabled: true, mode: "advanced", memoryCapacity: 900, emotionSensitivity: 1.4 });
    expect(next.subsystems).toMatchObject({ memory: false, goals: false, development: true });
    expect(next.weights).toMatchObject({ semantic: 0.9, recency: 0, lexical: 0.6 });
  });

  it("keeps independent consolidation and development controls when the mode changes", () => {
    const current = normalizeCharacterEngineSettings({
      consolidationEnabled: false, consolidationMinAgeMessages: 57,
      developmentRate: 0, maxTraitDrift: 0.12
    });
    expect(normalizeCharacterEngineSettings({ mode: "advanced" }, current)).toMatchObject({
      mode: "advanced", consolidationEnabled: false, consolidationMinAgeMessages: 57,
      developmentRate: 0, maxTraitDrift: 0.12
    });
  });

  it("bounds model costs and drift without discarding unrelated valid settings", () => {
    expect(normalizeCharacterEngineSettings({
      enabled: true, analysisMaxTokens: 99999,
      memoryCapacity: "bad", contextTokenBudget: 820, consolidationMinAgeMessages: -10,
      developmentRate: 4, maxTraitDrift: 4, weights: { semantic: -2, lexical: 9 }
    })).toMatchObject({
      enabled: true, analysisMaxTokens: 8000,
      memoryCapacity: DEFAULT_CHARACTER_ENGINE_SETTINGS.memoryCapacity,
      contextTokenBudget: 820, consolidationMinAgeMessages: 0,
      developmentRate: 2, maxTraitDrift: 0.5, weights: { semantic: 0, lexical: 2 }
    });
  });

  it("returns detached nested defaults so profile edits cannot change other sessions", () => {
    const first = normalizeCharacterEngineSettings(null);
    const second = normalizeCharacterEngineSettings(null);
    first.subsystems.memory = false;
    first.weights.semantic = 0;
    expect(second.subsystems.memory).toBe(true);
    expect(second.weights.semantic).toBe(DEFAULT_CHARACTER_ENGINE_SETTINGS.weights.semantic);
  });
});
