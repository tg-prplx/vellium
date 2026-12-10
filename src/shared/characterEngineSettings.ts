import {
  CE_SUBSYSTEMS,
  type CeMode,
  type CeRetrievalWeights,
  type CeSubsystemFlags,
  type CharacterEngineSettings
} from "./types/characterEngine";

export const DEFAULT_CE_WEIGHTS: CeRetrievalWeights = {
  semantic: 0.4,
  lexical: 0.1,
  importance: 0.2,
  recency: 0.1,
  emotional: 0.1,
  entity: 0.1,
  scene: 0.05,
  unresolved: 0.1
};

export const DEFAULT_CE_SUBSYSTEMS: CeSubsystemFlags = {
  personality: true,
  memory: true,
  emotions: true,
  relationships: true,
  beliefs: true,
  goals: true,
  reflection: true,
  // Personality drift is opt-in: it changes who the character is over time.
  development: false
};

export const DEFAULT_CHARACTER_ENGINE_SETTINGS: CharacterEngineSettings = {
  enabled: false,
  enableForNewChats: false,
  runInLightRp: false,
  mode: "balanced",
  analysisEveryTurns: 0,
  reflectionEveryMessages: 0,
  minMemoryImportance: 0.3,
  memoryCapacity: 400,
  recencyHalfLifeMessages: 120,
  forgettingRate: 0.5,
  emotionSensitivity: 1,
  contextTokenBudget: 700,
  retrievalTopK: 6,
  consolidationEnabled: true,
  consolidationMinAgeMessages: 24,
  developmentRate: 1,
  maxTraitDrift: 0.25,
  weights: DEFAULT_CE_WEIGHTS,
  realTimeDecay: false,
  messagesPerStoryHour: 4,
  preAnalysisTimeoutMs: 8000,
  analysisMaxTokens: 1400,
  analysisTemperature: 0.2,
  subsystems: DEFAULT_CE_SUBSYSTEMS
};

/** Cadence each mode uses when the user leaves the interval at 0 (auto). */
export const CE_MODE_DEFAULTS: Record<CeMode, { analysisEveryTurns: number; reflectionEveryMessages: number; preAnalysis: boolean; fullSchema: boolean; llmConsolidation: boolean }> = {
  lightweight: { analysisEveryTurns: 4, reflectionEveryMessages: 0, preAnalysis: false, fullSchema: false, llmConsolidation: false },
  balanced: { analysisEveryTurns: 2, reflectionEveryMessages: 40, preAnalysis: false, fullSchema: true, llmConsolidation: true },
  advanced: { analysisEveryTurns: 1, reflectionEveryMessages: 20, preAnalysis: true, fullSchema: true, llmConsolidation: true }
};

export function normalizeCeMode(raw: unknown, fallback: CeMode = "balanced"): CeMode {
  return raw === "lightweight" || raw === "balanced" || raw === "advanced" ? raw : fallback;
}

function num(raw: unknown, fallback: number, min: number, max: number, integer = false): number {
  const value = Number(raw);
  if (raw === null || raw === "" || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(min, Math.min(max, value));
  return integer ? Math.round(clamped) : clamped;
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

export function normalizeCeSubsystems(raw: unknown, fallback: CeSubsystemFlags = DEFAULT_CE_SUBSYSTEMS): CeSubsystemFlags {
  const input = record(raw);
  const out = { ...fallback };
  for (const key of CE_SUBSYSTEMS) {
    if (typeof input[key] === "boolean") out[key] = input[key] as boolean;
  }
  return out;
}

/** Partial overrides: only explicit booleans survive. */
export function normalizeCeSubsystemOverrides(raw: unknown): Partial<CeSubsystemFlags> {
  const input = record(raw);
  const out: Partial<CeSubsystemFlags> = {};
  for (const key of CE_SUBSYSTEMS) {
    if (typeof input[key] === "boolean") out[key] = input[key] as boolean;
  }
  return out;
}

export function normalizeCeWeights(raw: unknown): CeRetrievalWeights {
  const input = record(raw);
  const out = { ...DEFAULT_CE_WEIGHTS };
  for (const key of Object.keys(DEFAULT_CE_WEIGHTS) as Array<keyof CeRetrievalWeights>) {
    out[key] = num(input[key], DEFAULT_CE_WEIGHTS[key], 0, 2);
  }
  return out;
}

/** Field-by-field normalization: one bad value never resets the rest. */
export function normalizeCharacterEngineSettings(raw: unknown, current: CharacterEngineSettings = DEFAULT_CHARACTER_ENGINE_SETTINGS): CharacterEngineSettings {
  const input = record(raw);
  const d = current;
  return {
    enabled: typeof input.enabled === "boolean" ? input.enabled : d.enabled,
    enableForNewChats: typeof input.enableForNewChats === "boolean" ? input.enableForNewChats : d.enableForNewChats,
    runInLightRp: typeof input.runInLightRp === "boolean" ? input.runInLightRp : d.runInLightRp,
    mode: normalizeCeMode(input.mode, d.mode),
    analysisEveryTurns: num(input.analysisEveryTurns, d.analysisEveryTurns, 0, 20, true),
    reflectionEveryMessages: num(input.reflectionEveryMessages, d.reflectionEveryMessages, 0, 500, true),
    minMemoryImportance: num(input.minMemoryImportance, d.minMemoryImportance, 0, 0.95),
    memoryCapacity: num(input.memoryCapacity, d.memoryCapacity, 40, 20000, true),
    recencyHalfLifeMessages: num(input.recencyHalfLifeMessages, d.recencyHalfLifeMessages, 10, 100000, true),
    forgettingRate: num(input.forgettingRate, d.forgettingRate, 0, 1),
    emotionSensitivity: num(input.emotionSensitivity, d.emotionSensitivity, 0.25, 2),
    contextTokenBudget: num(input.contextTokenBudget, d.contextTokenBudget, 120, 4000, true),
    retrievalTopK: num(input.retrievalTopK, d.retrievalTopK, 1, 20, true),
    consolidationEnabled: typeof input.consolidationEnabled === "boolean" ? input.consolidationEnabled : d.consolidationEnabled,
    consolidationMinAgeMessages: num(input.consolidationMinAgeMessages, d.consolidationMinAgeMessages, 0, 100000, true),
    developmentRate: num(input.developmentRate, d.developmentRate, 0, 2),
    maxTraitDrift: num(input.maxTraitDrift, d.maxTraitDrift, 0, 0.5),
    weights: input.weights === undefined ? { ...d.weights } : normalizeCeWeights({ ...d.weights, ...record(input.weights) }),
    realTimeDecay: typeof input.realTimeDecay === "boolean" ? input.realTimeDecay : d.realTimeDecay,
    messagesPerStoryHour: num(input.messagesPerStoryHour, d.messagesPerStoryHour, 0, 60),
    preAnalysisTimeoutMs: num(input.preAnalysisTimeoutMs, d.preAnalysisTimeoutMs, 1000, 60000, true),
    analysisMaxTokens: num(input.analysisMaxTokens, d.analysisMaxTokens, 256, 8000, true),
    analysisTemperature: num(input.analysisTemperature, d.analysisTemperature, 0, 1.5),
    subsystems: input.subsystems === undefined ? { ...d.subsystems } : normalizeCeSubsystems(input.subsystems, d.subsystems)
  };
}
