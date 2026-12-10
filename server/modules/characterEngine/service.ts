import { db, newId } from "../../db.js";
import {
  CE_CORE_DIMENSIONS,
  CE_EMOTIONS,
  CE_RELATIONSHIP_DIMENSIONS,
  CE_TRAITS,
  type CeBeliefKind,
  type CeBeliefTruth,
  type CeCharacterOverview,
  type CeGoalHorizon,
  type CeGoalKind,
  type CeGoalStatus,
  type CeInspectorPayload,
  type CeMemoryQuery,
  type CeMemoryStatus,
  type CeMemoryType,
  type CeSessionOverview,
  type CeSubsystem
} from "../../../src/shared/types/characterEngine.js";
import { chatModeOf, effectiveMode, effectiveSubsystems, engineSettings, getProfile, getSession, pausedForMode, runsInLightRp, saveSession } from "./config.js";
import { resolveCharacterStateModel } from "./model.js";
import { activeJobRunId, chatParticipants, foldState, pendingMessages } from "./pipeline.js";
import {
  countVisibleMemories,
  deleteBelief as deleteBeliefRow,
  deleteGoal as deleteGoalRow,
  deleteMemory as deleteMemoryRow,
  deleteSnapshots,
  getBeliefScope,
  getGoalScope,
  getMemory,
  insertBelief,
  insertEvent,
  insertGoal,
  insertMemory,
  listBeliefs,
  listGoals,
  listRuns,
  listVisibleEvents,
  listVisibleMemories,
  queryMemories,
  revertEventsOfKinds,
  setEventReverted,
  getEvent,
  updateBeliefRow,
  updateGoalRow,
  updateMemory,
  withContestedFlags,
  type Scope
} from "./repository.js";
import { invalidateEngineWork } from "./lifecycle.js";

/* Route-facing operations for the inspector. GETs never call a model. */

const EMOTION_KEYS = new Set<string>([...CE_CORE_DIMENSIONS, ...CE_EMOTIONS]);
const REL_KEYS = new Set<string>(CE_RELATIONSHIP_DIMENSIONS);

function tailPosition(chatId: string, branchId: string): number {
  return (db.prepare("SELECT MAX(sort_order) AS pos FROM messages WHERE chat_id = ? AND branch_id = ? AND deleted = 0").get(chatId, branchId) as { pos: number | null }).pos ?? 0;
}

function setupFor(chatId: string, branchId: string, characterId: string, settings: Record<string, unknown>) {
  const engine = engineSettings(settings);
  const session = getSession(chatId, engine);
  const participant = chatParticipants(chatId).find((item) => item.id === characterId);
  if (!participant) return null;
  const profile = getProfile(characterId);
  const subsystems = effectiveSubsystems(engine, profile, session);
  return { engine, session, participant, profile, subsystems, scope: { chatId, branchId, characterId } as Scope };
}

export function sessionOverview(chatId: string, branchId: string, settings: Record<string, unknown>): CeSessionOverview {
  const engine = engineSettings(settings);
  const session = getSession(chatId, engine);
  const chatMode = chatModeOf(chatId);
  const active = engine.enabled && session.enabled;
  const characters: CeCharacterOverview[] = chatParticipants(chatId).map((participant) => {
    const profile = getProfile(participant.id);
    const subsystems = effectiveSubsystems(engine, profile, session);
    const scope = { chatId, branchId, characterId: participant.id };
    const isActive = active && profile.enabled;
    const state = isActive && (subsystems.emotions || subsystems.relationships)
      ? foldState({ participant, profile, subsystems, scope }, engine, session)
      : null;
    const lastAnalyzed = db.prepare("SELECT MAX(updated_at) AS at FROM ce_analysis_log WHERE chat_id = ? AND branch_id = ? AND status = 'done'").get(chatId, branchId) as { at: string | null };
    return {
      characterId: participant.id,
      name: participant.name,
      active: isActive,
      subsystems,
      moodSummary: state && subsystems.emotions ? state.moodSummary : "",
      emotions: state && subsystems.emotions ? state.emotions.values : null,
      memoryCount: countVisibleMemories(scope),
      beliefCount: listBeliefs(scope).filter((belief) => belief.status === "active").length,
      activeGoalCount: listGoals(scope).filter((goal) => goal.status === "active").length,
      lastAnalyzedAt: lastAnalyzed.at
    };
  });
  const runId = activeJobRunId(chatId, branchId);
  return {
    chatId,
    branchId,
    globalEnabled: engine.enabled,
    session,
    chatMode,
    pausedFor: pausedForMode(engine, session, chatMode),
    runInLightRp: runsInLightRp(engine, session),
    mode: effectiveMode(engine, session),
    modelAvailable: Boolean(resolveCharacterStateModel(settings)),
    pendingMessages: active ? pendingMessages(chatId, branchId, true).length : 0,
    characters,
    activeJob: runId ? listRuns(chatId, branchId, 5).find((run) => run.id === runId) ?? null : null
  };
}

export function inspector(chatId: string, branchId: string, characterId: string, settings: Record<string, unknown>): CeInspectorPayload | null {
  const setup = setupFor(chatId, branchId, characterId, settings);
  if (!setup) return null;
  const state = foldState(setup, setup.engine, setup.session);
  const scope = setup.scope;
  const allEvents = listVisibleEvents(scope, { includeReverted: true });
  const developmentEvents = allEvents.filter((event) => event.kind === "trait" || event.kind === "trait_note");
  state.development.notes = developmentEvents.filter((event) => event.kind === "trait_note")
    .map((event) => ({ eventId: event.id, note: String(event.payload.note || event.reason), at: event.createdAt, reverted: event.reverted }));
  return {
    chatId, branchId, characterId,
    name: setup.participant.name,
    profile: setup.profile,
    subsystems: setup.subsystems,
    state,
    emotionHistory: allEvents.filter((event) => !event.reverted && (event.kind === "emotion" || event.kind === "manual_emotion")).slice(-60).reverse(),
    relationshipHistory: allEvents.filter((event) => !event.reverted && (event.kind === "relationship" || event.kind === "manual_relationship")).slice(-80).reverse(),
    beliefs: listBeliefs(scope),
    goals: listGoals(scope),
    reflections: listVisibleMemories(scope, ["active", "contested", "archived"]).filter((memory) => memory.type === "reflective").reverse(),
    developmentEvents: developmentEvents.reverse(),
    frozen: setup.session.frozen[characterId] ?? []
  };
}

export function memoriesPage(chatId: string, branchId: string, characterId: string, query: CeMemoryQuery) {
  const scope = { chatId, branchId, characterId };
  const contradicted = new Set(listVisibleMemories(scope, ["active", "contested", "archived"]).flatMap((memory) => memory.contradicts));
  const page = queryMemories(scope, query, [...contradicted]);
  const items = withContestedFlags(page.items).map((memory) => memory.status === "active" && contradicted.has(memory.id) ? { ...memory, status: "contested" as const } : memory);
  return { items, total: page.total };
}

function clamp(value: unknown, lo: number, hi: number, fallback: number) {
  const num = Number(value);
  return value === undefined || !Number.isFinite(num) ? fallback : Math.max(lo, Math.min(hi, num));
}

function strings(raw: unknown, max: number): string[] {
  return Array.isArray(raw) ? raw.map((item) => String(item).trim().slice(0, 60)).filter(Boolean).slice(0, max) : [];
}

const MEMORY_TYPES = new Set(["episodic", "semantic", "social", "emotional", "reflective", "prospective"]);
const MEMORY_STATUSES = new Set(["active", "archived"]);

export function createManualMemory(chatId: string, branchId: string, characterId: string, body: Record<string, unknown>) {
  const content = String(body.content || "").trim().slice(0, 600);
  if (!content) return null;
  invalidateEngineWork({ chatId, branchId, characterId });
  return insertMemory({ chatId, branchId, characterId }, {
    type: MEMORY_TYPES.has(String(body.type)) ? body.type as CeMemoryType : "episodic",
    content, importance: clamp(body.importance, 0, 1, 0.7), emotionalImpact: clamp(body.emotionalImpact, -1, 1, 0), confidence: clamp(body.confidence, 0, 1, 1),
    entities: strings(body.entities, 8), tags: strings(body.tags, 8), sourceMessageIds: [], anchorMessageId: null,
    position: tailPosition(chatId, branchId), origin: "manual", pinned: body.pinned === true
  });
}

export function patchMemory(id: string, body: Record<string, unknown>) {
  const current = getMemory(id);
  if (!current) return null;
  invalidateEngineWork(current);
  return updateMemory(id, {
    content: typeof body.content === "string" && body.content.trim() ? body.content.trim().slice(0, 600) : undefined,
    type: MEMORY_TYPES.has(String(body.type)) ? body.type as CeMemoryType : undefined,
    importance: body.importance === undefined ? undefined : clamp(body.importance, 0, 1, current.importance),
    emotionalImpact: body.emotionalImpact === undefined ? undefined : clamp(body.emotionalImpact, -1, 1, current.emotionalImpact),
    confidence: body.confidence === undefined ? undefined : clamp(body.confidence, 0, 1, current.confidence),
    tags: body.tags === undefined ? undefined : strings(body.tags, 8),
    entities: body.entities === undefined ? undefined : strings(body.entities, 8),
    pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
    status: MEMORY_STATUSES.has(String(body.status)) ? body.status as CeMemoryStatus : undefined,
    resolved: typeof body.resolved === "boolean" ? body.resolved : undefined
  });
}

export function deleteMemory(id: string) {
  const memory = getMemory(id);
  if (!memory) return false;
  invalidateEngineWork(memory);
  return deleteMemoryRow(id);
}

const BELIEF_KINDS = new Set(["world_fact", "observed", "hearsay", "assumption", "suspicion", "secret"]);
const TRUTH = new Set(["unknown", "true", "false"]);

export function createManualBelief(chatId: string, branchId: string, characterId: string, body: Record<string, unknown>) {
  const statement = String(body.statement || "").trim().slice(0, 400);
  if (!statement) return null;
  invalidateEngineWork({ chatId, branchId, characterId });
  return insertBelief({ chatId, branchId, characterId }, {
    subject: String(body.subject || "").slice(0, 80), statement, kind: BELIEF_KINDS.has(String(body.kind)) ? body.kind as CeBeliefKind : "observed",
    confidence: clamp(body.confidence, 0.05, 1, 0.8), source: String(body.source || "").slice(0, 60), entities: strings(body.entities, 8),
    truth: TRUTH.has(String(body.truth)) ? body.truth as CeBeliefTruth : "unknown", anchorMessageId: null, position: tailPosition(chatId, branchId)
  });
}

export function patchBelief(id: string, body: Record<string, unknown>) {
  const scope = getBeliefScope(id);
  if (!scope) return false;
  invalidateEngineWork(scope);
  return updateBeliefRow(id, {
    statement: typeof body.statement === "string" && body.statement.trim() ? body.statement.trim().slice(0, 400) : undefined,
    subject: typeof body.subject === "string" ? body.subject.slice(0, 80) : undefined,
    kind: BELIEF_KINDS.has(String(body.kind)) ? body.kind as CeBeliefKind : undefined,
    confidence: body.confidence === undefined ? undefined : clamp(body.confidence, 0.05, 1, 0.7),
    truth: TRUTH.has(String(body.truth)) ? body.truth as CeBeliefTruth : undefined,
    source: typeof body.source === "string" ? body.source.slice(0, 60) : undefined,
    status: body.status === "active" || body.status === "retracted" ? body.status : undefined
  });
}

export function deleteBelief(id: string) {
  const scope = getBeliefScope(id);
  if (!scope) return false;
  invalidateEngineWork(scope);
  return deleteBeliefRow(id);
}

export function deleteGoal(id: string) {
  const scope = getGoalScope(id);
  if (!scope) return false;
  invalidateEngineWork(scope);
  return deleteGoalRow(id);
}

const GOAL_KINDS = new Set(["desire", "intention", "promise", "hidden_motive", "inner_conflict", "unfinished_business"]);
const GOAL_STATUSES = new Set(["active", "completed", "abandoned", "blocked", "dormant"]);

export function createManualGoal(chatId: string, branchId: string, characterId: string, body: Record<string, unknown>) {
  const title = String(body.title || "").trim().slice(0, 200);
  if (!title) return null;
  invalidateEngineWork({ chatId, branchId, characterId });
  return insertGoal({ chatId, branchId, characterId }, {
    title, description: String(body.description || "").slice(0, 400), kind: GOAL_KINDS.has(String(body.kind)) ? body.kind as CeGoalKind : "intention",
    horizon: body.horizon === "long" ? "long" : "short" as CeGoalHorizon, priority: clamp(body.priority, 0, 1, 0.6),
    completionCriteria: String(body.completionCriteria || "").slice(0, 300), anchorMessageId: null, position: tailPosition(chatId, branchId)
  });
}

export function patchGoal(id: string, body: Record<string, unknown>) {
  const scope = getGoalScope(id);
  if (!scope) return false;
  invalidateEngineWork(scope);
  return updateGoalRow(id, {
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 200) : undefined,
    description: typeof body.description === "string" ? body.description.slice(0, 400) : undefined,
    kind: GOAL_KINDS.has(String(body.kind)) ? body.kind as CeGoalKind : undefined,
    horizon: body.horizon === "long" || body.horizon === "short" ? body.horizon : undefined,
    priority: body.priority === undefined ? undefined : clamp(body.priority, 0, 1, 0.5),
    completionCriteria: typeof body.completionCriteria === "string" ? body.completionCriteria.slice(0, 300) : undefined,
    status: GOAL_STATUSES.has(String(body.status)) ? body.status as CeGoalStatus : undefined
  });
}

/** Manual state edits are events too (unanchored, at the current tail), so they fold and fork like everything else. */
export function setManualState(chatId: string, branchId: string, characterId: string, body: Record<string, unknown>) {
  invalidateEngineWork({ chatId, branchId, characterId });
  deleteSnapshots(chatId, branchId);
  const scope = { chatId, branchId, characterId };
  const position = tailPosition(chatId, branchId);
  if (body.emotions && typeof body.emotions === "object") {
    const values: Record<string, number> = {};
    for (const [key, value] of Object.entries(body.emotions as Record<string, unknown>)) {
      if (EMOTION_KEYS.has(key) && Number.isFinite(Number(value))) values[key] = Number(value);
    }
    if (Object.keys(values).length) insertEvent(scope, { kind: "manual_emotion", payload: { values }, reason: "Manual edit", anchorMessageId: null, position, idempotencyKey: `manual:${newId()}` });
  }
  if (body.relationship && typeof body.relationship === "object") {
    const rel = body.relationship as Record<string, unknown>;
    const target = String(rel.target || "").trim().slice(0, 80);
    const values: Record<string, number> = {};
    for (const [key, value] of Object.entries(rel.values && typeof rel.values === "object" ? rel.values as Record<string, unknown> : {})) {
      if (REL_KEYS.has(key) && Number.isFinite(Number(value))) values[key] = Number(value);
    }
    if (target && Object.keys(values).length) {
      insertEvent(scope, { kind: "manual_relationship", target, payload: { target, name: String(rel.name || target).slice(0, 80), values }, reason: "Manual edit", anchorMessageId: null, position, idempotencyKey: `manual:${newId()}` });
    }
  }
}

/** Freeze/unfreeze parameters. Freezing pins the current value with a manual event. */
export function setFrozen(chatId: string, branchId: string, characterId: string, keys: unknown, settings: Record<string, unknown>) {
  const setup = setupFor(chatId, branchId, characterId, settings);
  if (!setup) return null;
  const next = (Array.isArray(keys) ? keys : []).map((key) => String(key)).filter((key) => {
    const [kind, a, b] = key.split(".");
    if (kind === "emotion") return EMOTION_KEYS.has(a);
    if (kind === "trait") return (CE_TRAITS as readonly string[]).includes(a);
    if (kind === "relationship") return Boolean(a) && REL_KEYS.has(b);
    return false;
  }).slice(0, 80);
  const previous = new Set(setup.session.frozen[characterId] ?? []);
  const added = next.filter((key) => !previous.has(key));
  if (added.length) {
    const state = foldState(setup, setup.engine, setup.session);
    const emotions: Record<string, number> = {};
    const traits: Record<string, number> = {};
    const relationships = new Map<string, Record<string, number>>();
    for (const key of added) {
      const [kind, a, b] = key.split(".");
      if (kind === "emotion") emotions[a] = state.emotions.values[a as keyof typeof state.emotions.values];
      if (kind === "trait") traits[a] = state.development.effective[a as keyof typeof state.development.effective];
      if (kind === "relationship") {
        const rel = state.relationships.find((item) => item.target === a);
        if (rel) relationships.set(a, { ...(relationships.get(a) || {}), [b]: rel.stable[b as keyof typeof rel.stable] });
      }
    }
    if (Object.keys(emotions).length) setManualState(chatId, branchId, characterId, { emotions });
    if (Object.keys(traits).length) insertEvent(setup.scope, { kind: "manual_trait", payload: { values: traits }, anchorMessageId: null,
      position: tailPosition(chatId, branchId), idempotencyKey: `manual:${newId()}`, reason: "Frozen trait" });
    for (const [target, values] of relationships) {
      const rel = state.relationships.find((item) => item.target === target);
      setManualState(chatId, branchId, characterId, { relationship: { target, name: rel?.targetName, values: { ...rel?.stable, ...values } } });
    }
  }
  const frozen = { ...setup.session.frozen, [characterId]: next };
  if (!next.length) delete frozen[characterId];
  return saveSession(chatId, { frozen }, setup.engine);
}

/** Reset one subsystem of a character in this branch. Event-based state is reverted (restorable), rows are deleted. */
export function resetSubsystem(chatId: string, branchId: string, characterId: string, subsystem: CeSubsystem): boolean {
  const scope = { chatId, branchId, characterId };
  invalidateEngineWork(scope);
  deleteSnapshots(chatId, branchId);
  return db.transaction(() => {
    switch (subsystem) {
      case "emotions": revertEventsOfKinds(scope, ["emotion", "manual_emotion"]); return true;
      case "relationships": revertEventsOfKinds(scope, ["relationship", "manual_relationship"]); return true;
      case "development": revertEventsOfKinds(scope, ["trait", "trait_note", "manual_trait"]); return true;
      case "memory":
        for (const memory of listVisibleMemories(scope, ["active", "contested", "archived", "consolidated"])) deleteMemory(memory.id);
        return true;
      case "reflection":
        for (const memory of listVisibleMemories(scope, ["active", "contested", "archived"]).filter((item) => item.type === "reflective")) deleteMemory(memory.id);
        return true;
      case "beliefs":
        for (const belief of listBeliefs(scope)) deleteBelief(belief.id);
        return true;
      case "goals":
        for (const goal of listGoals(scope)) deleteGoal(goal.id);
        return true;
      default:
        return false;
    }
  })();
}

export function setEventRevertedState(eventId: string, reverted: boolean) {
  const event = getEvent(eventId);
  if (!event) return null;
  const scope = db.prepare("SELECT chat_id, branch_id FROM ce_events WHERE id = ?").get(eventId) as { chat_id: string; branch_id: string };
  invalidateEngineWork({ chatId: scope.chat_id, branchId: scope.branch_id });
  deleteSnapshots(scope.chat_id, scope.branch_id);
  setEventReverted(eventId, reverted);
  return getEvent(eventId);
}


export { listRuns };
