/*
 * Advanced Character Engine contracts shared by the renderer and the API.
 * Numeric state never travels into prompts: the server turns it into short
 * natural-language descriptions before the main model sees it.
 */

export const CE_SUBSYSTEMS = ["personality", "memory", "emotions", "relationships", "beliefs", "goals", "reflection", "development"] as const;
export type CeSubsystem = typeof CE_SUBSYSTEMS[number];
export type CeSubsystemFlags = Record<CeSubsystem, boolean>;

export type CeMode = "lightweight" | "balanced" | "advanced";

export const CE_MEMORY_TYPES = ["episodic", "semantic", "social", "emotional", "reflective", "prospective"] as const;
export type CeMemoryType = typeof CE_MEMORY_TYPES[number];
export type CeMemoryStatus = "active" | "archived" | "consolidated" | "contested";
export type CeMemoryOrigin = "analysis" | "reflection" | "consolidation" | "manual";

export const CE_CORE_DIMENSIONS = ["valence", "arousal", "dominance", "energy", "stress"] as const;
export type CeCoreDimension = typeof CE_CORE_DIMENSIONS[number];
export const CE_EMOTIONS = ["happiness", "sadness", "anger", "fear", "anxiety", "affection", "jealousy", "embarrassment", "excitement", "frustration", "loneliness", "curiosity", "boredom"] as const;
export type CeEmotion = typeof CE_EMOTIONS[number];
export type CeEmotionKey = CeCoreDimension | CeEmotion;
export type CeEmotionVector = Record<CeEmotionKey, number>;

export const CE_RELATIONSHIP_DIMENSIONS = ["trust", "affection", "attachment", "respect", "attraction", "comfort", "familiarity", "resentment", "suspicion", "fear", "loyalty", "rivalry"] as const;
export type CeRelationshipDimension = typeof CE_RELATIONSHIP_DIMENSIONS[number];
export type CeRelationshipVector = Record<CeRelationshipDimension, number>;

export const CE_TRAITS = ["openness", "conscientiousness", "extraversion", "agreeableness", "neuroticism"] as const;
export type CeTrait = typeof CE_TRAITS[number];
export type CeTraitVector = Record<CeTrait, number>;

export const CE_BELIEF_KINDS = ["world_fact", "observed", "hearsay", "assumption", "suspicion", "secret"] as const;
export type CeBeliefKind = typeof CE_BELIEF_KINDS[number];
/** What the narrative (not the character) knows about a belief. */
export type CeBeliefTruth = "unknown" | "true" | "false";

export const CE_GOAL_KINDS = ["desire", "intention", "promise", "hidden_motive", "inner_conflict", "unfinished_business"] as const;
export type CeGoalKind = typeof CE_GOAL_KINDS[number];
export type CeGoalHorizon = "short" | "long";
export type CeGoalStatus = "active" | "completed" | "abandoned" | "blocked" | "dormant";

export interface CeRetrievalWeights {
  semantic: number;
  lexical: number;
  importance: number;
  recency: number;
  emotional: number;
  entity: number;
  scene: number;
  unresolved: number;
}

/** Global engine settings, stored as `settings.characterEngine`. */
export interface CharacterEngineSettings {
  /** Master switch: off means no engine work of any kind. */
  enabled: boolean;
  /** New chats start with the engine on for their characters. */
  enableForNewChats: boolean;
  /** Light RP is meant to be cheap: the engine pauses there unless this (or the chat) allows it. */
  runInLightRp: boolean;
  mode: CeMode;
  /** Analyze after this many new visible turns; 0 uses the mode default. */
  analysisEveryTurns: number;
  /** Reflect after this many analyzed messages; 0 uses the mode default. */
  reflectionEveryMessages: number;
  minMemoryImportance: number;
  /** Active memories per character and branch before forgetting/consolidation. */
  memoryCapacity: number;
  recencyHalfLifeMessages: number;
  /** 0 keeps everything active longer, 1 archives weak memories aggressively. */
  forgettingRate: number;
  /** Global multiplier on emotional reactions. */
  emotionSensitivity: number;
  contextTokenBudget: number;
  retrievalTopK: number;
  consolidationEnabled: boolean;
  consolidationMinAgeMessages: number;
  /** Multiplier for automatic trait development; 0 prevents new drift. */
  developmentRate: number;
  /** Maximum absolute trait offset from the profile baseline. */
  maxTraitDrift: number;
  weights: CeRetrievalWeights;
  /** Let wall-clock time between sessions decay transient emotions. Off by default. */
  realTimeDecay: boolean;
  /** One story hour counts as this many messages of emotional decay. */
  messagesPerStoryHour: number;
  preAnalysisTimeoutMs: number;
  analysisMaxTokens: number;
  analysisTemperature: number;
  subsystems: CeSubsystemFlags;
}

export interface CharacterEngineAppSettings {
  characterEngine?: CharacterEngineSettings;
  /** `character_state` model role: falls back to the compression, then the active model. */
  characterStateProviderId?: string | null;
  characterStateModel?: string | null;
}

/** Per-character engine profile (the card itself is never modified). */
export interface CeCharacterProfile {
  characterId: string;
  enabled: boolean;
  subsystems: Partial<CeSubsystemFlags>;
  traits: CeTraitVector;
  lockedTraits: CeTrait[];
  values: string[];
  /** Resting emotional state; missing keys use derived defaults. */
  baseline: Partial<CeEmotionVector>;
  /** Per-emotion reaction multipliers (0.2–2.5). */
  sensitivity: Partial<Record<CeEmotionKey, number>>;
  /** 0 = volatile, 1 = slow to change. */
  inertia: number;
  /** How quickly resentment fades (0 = holds grudges). */
  forgiveness: number;
  /** Treats teasing/insults lightly (0) or takes them to heart (1). */
  thinSkin: number;
  updatedAt: string | null;
}

/** Per-chat (session) engine configuration. */
export interface CeSessionConfig {
  chatId: string;
  enabled: boolean;
  mode: CeMode | null;
  /** Run in Light RP for this chat; null follows the global "run in Light RP" setting. */
  lightRp: boolean | null;
  subsystems: Partial<CeSubsystemFlags>;
  /** Characters currently not in the scene: they do not observe new events. */
  absentCharacterIds: string[];
  /** Parameters (e.g. "emotion.anger", "relationship.user.trust") events may not change. */
  frozen: Record<string, string[]>;
  updatedAt: string | null;
}

export interface CeMemory {
  id: string;
  chatId: string;
  branchId: string;
  characterId: string;
  type: CeMemoryType;
  content: string;
  importance: number;
  emotionalImpact: number;
  confidence: number;
  entities: string[];
  tags: string[];
  sourceMessageIds: string[];
  sourceMemoryIds: string[];
  /** Earlier memories this one contradicts (they show as contested while this is visible). */
  contradicts: string[];
  anchorMessageId: string | null;
  position: number;
  sceneLabel: string;
  createdAt: string;
  updatedAt: string;
  lastRecalledAt: string | null;
  recallCount: number;
  pinned: boolean;
  status: CeMemoryStatus;
  origin: CeMemoryOrigin;
  consolidatedInto: string | null;
  resolved: boolean;
}

export interface CeEmotionState {
  values: CeEmotionVector;
  baseline: CeEmotionVector;
  tension: number;
  /** Slow-moving average of valence. */
  mood: number;
}

export interface CeRelationshipState {
  target: string;
  targetName: string;
  stable: CeRelationshipVector;
  momentary: CeRelationshipVector;
  effective: CeRelationshipVector;
  interactions: number;
  lastInterpretation: string;
}

export interface CeBelief {
  id: string;
  characterId: string;
  subject: string;
  statement: string;
  kind: CeBeliefKind;
  confidence: number;
  baseConfidence: number;
  source: string;
  entities: string[];
  truth: CeBeliefTruth;
  status: "active" | "retracted";
  anchorMessageId: string | null;
  createdAt: string;
  history: Array<{ eventId: string; delta: number; note: string; statement?: string; at: string }>;
  contradictions: string[];
}

export interface CeGoal {
  id: string;
  characterId: string;
  title: string;
  description: string;
  kind: CeGoalKind;
  horizon: CeGoalHorizon;
  priority: number;
  progress: number;
  status: CeGoalStatus;
  completionCriteria: string;
  anchorMessageId: string | null;
  createdAt: string;
  history: Array<{ eventId: string; note: string; status?: CeGoalStatus; at: string }>;
}

export type CeEventKind = "emotion" | "relationship" | "belief" | "goal" | "trait" | "trait_note" | "time" | "manual_emotion" | "manual_relationship" | "manual_trait";

export interface CeEvent {
  id: string;
  seq: number;
  characterId: string;
  kind: CeEventKind;
  target: string;
  payload: Record<string, unknown>;
  reason: string;
  importance: number;
  anchorMessageId: string | null;
  position: number;
  reverted: boolean;
  createdAt: string;
}

export interface CeDevelopment {
  base: CeTraitVector;
  drift: CeTraitVector;
  effective: CeTraitVector;
  pressure: CeTraitVector;
  notes: Array<{ eventId: string; note: string; at: string; reverted: boolean }>;
}

export interface CeCharacterState {
  characterId: string;
  name: string;
  emotions: CeEmotionState;
  relationships: CeRelationshipState[];
  development: CeDevelopment;
  /** Plain-language mood line safe to show in the UI. */
  moodSummary: string;
  eventCount: number;
  computedFrom: "snapshot" | "full";
}

export interface CeCharacterOverview {
  characterId: string;
  name: string;
  active: boolean;
  subsystems: CeSubsystemFlags;
  moodSummary: string;
  emotions: CeEmotionVector | null;
  memoryCount: number;
  beliefCount: number;
  activeGoalCount: number;
  lastAnalyzedAt: string | null;
}

export type CeChatMode = "rp" | "light_rp" | "pure_chat";

export interface CeSessionOverview {
  chatId: string;
  branchId: string;
  globalEnabled: boolean;
  session: CeSessionConfig;
  /** The chat's current mode, and why the engine sits idle in it (null when it can run). */
  chatMode: CeChatMode;
  pausedFor: Exclude<CeChatMode, "rp"> | null;
  /** Effective "run in Light RP" for this chat (session override, else global). */
  runInLightRp: boolean;
  mode: CeMode;
  modelAvailable: boolean;
  pendingMessages: number;
  characters: CeCharacterOverview[];
  activeJob: CeRunSummary | null;
}

export interface CeInspectorPayload {
  chatId: string;
  branchId: string;
  characterId: string;
  name: string;
  profile: CeCharacterProfile;
  subsystems: CeSubsystemFlags;
  state: CeCharacterState;
  emotionHistory: CeEvent[];
  relationshipHistory: CeEvent[];
  beliefs: CeBelief[];
  goals: CeGoal[];
  reflections: CeMemory[];
  developmentEvents: CeEvent[];
  frozen: string[];
}

export interface CeMemoryQuery {
  q?: string;
  type?: CeMemoryType | "";
  status?: CeMemoryStatus | "all" | "";
  pinned?: boolean;
  limit?: number;
  offset?: number;
}

export interface CeRetrievalItem {
  memoryId: string;
  content: string;
  type: CeMemoryType;
  score: number;
  features: Record<string, number>;
  reasons: string[];
  tokens: number;
}

export interface CeContextSectionTrace {
  key: string;
  tokens: number;
  budget: number;
  items: number;
}

export interface CeRetrievalTrace {
  messageId: string | null;
  characterId: string;
  characterName: string;
  createdAt: string;
  budget: number;
  usedTokens: number;
  sections: CeContextSectionTrace[];
  memories: CeRetrievalItem[];
  skipped: Array<{ memoryId: string; reason: string }>;
  timings: Record<string, number>;
  semantic: boolean;
}

export interface CeRunSummary {
  id: string;
  chatId: string;
  branchId: string;
  kind: "analysis" | "reflection" | "development" | "consolidation" | "backfill" | "pre_analysis";
  status: "running" | "done" | "failed" | "skipped";
  detail: string;
  stages: Record<string, number>;
  startedAt: string;
  durationMs: number | null;
}
