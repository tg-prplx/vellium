import { createHash } from "crypto";
import { db } from "../../db.js";
import type {
  CeCharacterProfile,
  CeCharacterState,
  CeEmotionKey,
  CeEmotionState,
  CeEvent,
  CeRelationshipVector,
  CeTrait,
  CeTraitVector,
  CharacterEngineSettings
} from "../../../src/shared/types/characterEngine.js";
import { applyEmotionEvent, decayEmotions, deriveBaseline, deriveSensitivity, describeEmotionState, initialEmotionState, setEmotionValues } from "./emotions.js";
import { accumulateTraitPressure, effectiveTraits, MIN_TRAIT_EVIDENCE, traitDrift, zeroTraits } from "./personality.js";
import { applyRelationshipEvent, decayRelationship, effectiveRelationship, newRelationship, setRelationshipValues, type RelationshipContext, type RelationshipRecord } from "./relationships.js";
import { eventFingerprint, getSnapshot, listVisibleEvents, putSnapshot, type Scope } from "./repository.js";

/*
 * Character state is never stored as mutable numbers: it is the fold of the
 * visible events of one branch over story time. Snapshots only cache a fold
 * prefix and are validated by a fingerprint of the events they cover, so an
 * edit, deletion or regeneration before the snapshot simply forces a refold.
 */

const FOLD_KINDS = ["emotion", "relationship", "time", "manual_emotion", "manual_relationship", "trait", "trait_note"] as const;
const SNAPSHOT_SETTLE_WINDOW = 12;
const SNAPSHOT_MIN_EVENTS = 25;

interface FoldState {
  emotions: CeEmotionState;
  relationships: Record<string, RelationshipRecord>;
  pressure: CeTraitVector;
  notes: Array<{ eventId: string; note: string; at: string }>;
  position: number;
  eventCount: number;
}

export interface FoldOptions {
  profile: CeCharacterProfile;
  engine: CharacterEngineSettings;
  frozen: string[];
  name: string;
  /** Include wall-clock decay since the last message (only when the user enabled it). */
  realTimeHours?: number;
}

function configVersion(options: FoldOptions): number {
  const key = JSON.stringify([options.profile.traits, options.profile.baseline, options.profile.sensitivity, options.profile.inertia,
    options.profile.forgiveness, options.profile.thinSkin, options.profile.lockedTraits, options.engine.emotionSensitivity,
    options.engine.messagesPerStoryHour, [...options.frozen].sort()]);
  return parseInt(createHash("sha1").update(key).digest("hex").slice(0, 7), 16);
}

function freshState(options: FoldOptions): FoldState {
  return {
    emotions: initialEmotionState(deriveBaseline(options.profile.traits, options.profile.baseline)),
    relationships: {},
    pressure: zeroTraits(),
    notes: [],
    position: 0,
    eventCount: 0
  };
}

function numberMap<K extends string>(raw: unknown): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const num = Number(value);
    if (Number.isFinite(num)) out[key as K] = num;
  }
  return out;
}

function decayAll(state: FoldState, dt: number, frozen: Set<string>, relCtx: RelationshipContext): FoldState {
  if (!(dt > 0)) return state;
  const relationships: Record<string, RelationshipRecord> = {};
  for (const [key, record] of Object.entries(state.relationships)) relationships[key] = decayRelationship(record, dt, relCtx);
  return { ...state, emotions: decayEmotions(state.emotions, dt, frozen), relationships };
}

function applyEvent(state: FoldState, event: CeEvent, options: FoldOptions, frozen: Set<string>, relCtx: RelationshipContext): FoldState {
  const payload = event.payload;
  switch (event.kind) {
    case "emotion": {
      const sourceKey = typeof payload.source === "string" ? payload.source : "";
      const relationship: CeRelationshipVector | null = sourceKey && state.relationships[sourceKey] ? effectiveRelationship(state.relationships[sourceKey]) : null;
      const result = applyEmotionEvent(state.emotions, {
        deltas: numberMap<CeEmotionKey>(payload.deltas),
        intensity: Number(payload.intensity ?? 0.5),
        tags: Array.isArray(payload.tags) ? payload.tags.map(String) : []
      }, {
        sensitivity: deriveSensitivity(options.profile.traits, options.profile.sensitivity),
        globalSensitivity: options.engine.emotionSensitivity,
        inertia: options.profile.inertia,
        thinSkin: options.profile.thinSkin,
        relationship,
        frozen
      });
      return { ...state, emotions: result.state };
    }
    case "manual_emotion":
      return { ...state, emotions: setEmotionValues(state.emotions, numberMap<CeEmotionKey>(payload.values)) };
    case "relationship":
    case "manual_relationship": {
      const target = String(event.target || payload.target || "").trim();
      if (!target) return state;
      const existing = state.relationships[target] ?? newRelationship(target, String(payload.name || target));
      const named = { ...existing, name: String(payload.name || existing.name) };
      const next = event.kind === "manual_relationship"
        ? setRelationshipValues(named, numberMap(payload.values))
        : applyRelationshipEvent(named, numberMap(payload.deltas), event.importance || Number(payload.importance) || 0.5, String(payload.interpretation || event.reason || ""), relCtx);
      return { ...state, relationships: { ...state.relationships, [target]: next } };
    }
    case "trait": {
      if ((Number(payload.evidence) || 0) < MIN_TRAIT_EVIDENCE) return state;
      const locked = new Set<CeTrait>(options.profile.lockedTraits);
      for (const key of frozen) if (key.startsWith("trait.")) locked.add(key.slice(6) as CeTrait);
      return { ...state, pressure: accumulateTraitPressure(state.pressure, numberMap<CeTrait>(payload.deltas), locked) };
    }
    case "trait_note":
      return { ...state, notes: [...state.notes, { eventId: event.id, note: String(payload.note || event.reason || "").slice(0, 300), at: event.createdAt }].slice(-20) };
    default:
      return state;
  }
}

function storyDecay(event: CeEvent, engine: CharacterEngineSettings): number {
  if (event.kind !== "time") return 0;
  const minutes = Math.max(0, Math.min(60 * 24 * 365, Number(event.payload.minutes) || 0));
  return minutes / 60 * engine.messagesPerStoryHour;
}

function tailPosition(scope: Scope): { position: number; createdAt: string | null } {
  const row = db.prepare("SELECT MAX(sort_order) AS pos, MAX(created_at) AS at FROM messages WHERE chat_id = ? AND branch_id = ? AND deleted = 0")
    .get(scope.chatId, scope.branchId) as { pos: number | null; at: string | null };
  return { position: row.pos ?? 0, createdAt: row.at };
}

function toCharacterState(scope: Scope, state: FoldState, options: FoldOptions, computedFrom: CeCharacterState["computedFrom"]): CeCharacterState {
  const locked = new Set<CeTrait>(options.profile.lockedTraits);
  const drift = traitDrift(state.pressure, locked);
  return {
    characterId: scope.characterId,
    name: options.name,
    emotions: state.emotions,
    relationships: Object.values(state.relationships).map((record) => ({
      target: record.target,
      targetName: record.name,
      stable: record.stable,
      momentary: record.momentary,
      effective: effectiveRelationship(record),
      interactions: record.interactions,
      lastInterpretation: record.lastInterpretation
    })),
    development: {
      base: options.profile.traits,
      drift,
      effective: effectiveTraits(options.profile.traits, drift),
      pressure: state.pressure,
      notes: state.notes.map((note) => ({ ...note, reverted: false }))
    },
    moodSummary: describeEmotionState(state.emotions),
    eventCount: state.eventCount,
    computedFrom
  };
}

/** Fold the branch's visible events into the current character state. */
export function computeCharacterState(scope: Scope, options: FoldOptions): CeCharacterState {
  const frozen = new Set(options.frozen);
  const relCtx: RelationshipContext = { traits: options.profile.traits, forgiveness: options.profile.forgiveness, thinSkin: options.profile.thinSkin, frozen };
  const version = configVersion(options);
  const tail = tailPosition(scope);
  const settle = tail.position - SNAPSHOT_SETTLE_WINDOW;

  let state = freshState(options);
  let computedFrom: CeCharacterState["computedFrom"] = "full";
  const snapshot = getSnapshot(scope);
  if (snapshot && snapshot.version === version && snapshot.position <= tail.position && eventFingerprint(scope, snapshot.position) === snapshot.fingerprint) {
    state = snapshot.state as FoldState;
    computedFrom = "snapshot";
  }
  const events = listVisibleEvents(scope, { kinds: [...FOLD_KINDS], afterPosition: computedFrom === "snapshot" ? state.position : undefined });

  let captured: FoldState | null = null;
  let sinceSnapshot = 0;
  for (const event of events) {
    if (captured === null && event.position > settle && sinceSnapshot >= SNAPSHOT_MIN_EVENTS) captured = state;
    const dt = Math.max(0, event.position - state.position);
    state = decayAll(state, dt, frozen, relCtx);
    state = applyEvent(state, event, options, frozen, relCtx);
    const extra = storyDecay(event, options.engine);
    if (extra > 0) state = decayAll(state, extra, frozen, relCtx);
    state = { ...state, position: Math.max(state.position, event.position), eventCount: state.eventCount + 1 };
    sinceSnapshot += 1;
  }
  if (captured === null && sinceSnapshot >= SNAPSHOT_MIN_EVENTS && state.position <= settle) captured = state;
  if (captured && captured.position > 0) {
    putSnapshot(scope, captured.position, eventFingerprint(scope, captured.position), captured, version);
  }

  let current = decayAll(state, Math.max(0, tail.position - state.position), frozen, relCtx);
  if (options.realTimeHours && options.realTimeHours > 0) {
    current = decayAll(current, options.realTimeHours * options.engine.messagesPerStoryHour, frozen, relCtx);
  }
  return toCharacterState(scope, current, options, computedFrom);
}

/** Hours since the branch's last message; used only when real-time decay is enabled. */
export function hoursSinceLastMessage(scope: Scope): number {
  const tail = tailPosition(scope);
  if (!tail.createdAt) return 0;
  const elapsed = Date.now() - Date.parse(tail.createdAt);
  return Number.isFinite(elapsed) && elapsed > 0 ? Math.min(24 * 30, elapsed / 3_600_000) : 0;
}
