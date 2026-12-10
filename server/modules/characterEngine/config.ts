import { db, now } from "../../db.js";
import { CE_MODE_DEFAULTS, DEFAULT_CHARACTER_ENGINE_SETTINGS, normalizeCeMode, normalizeCeSubsystemOverrides, normalizeCharacterEngineSettings } from "../../../src/shared/characterEngineSettings.js";
import {
  CE_EMOTIONS,
  CE_CORE_DIMENSIONS,
  CE_SUBSYSTEMS,
  CE_TRAITS,
  type CeCharacterProfile,
  type CeChatMode,
  type CeEmotionKey,
  type CeMode,
  type CeSessionConfig,
  type CeSubsystemFlags,
  type CeTrait,
  type CharacterEngineSettings
} from "../../../src/shared/types/characterEngine.js";
import { DEFAULT_TRAITS, normalizeTraits } from "./personality.js";
import { invalidateEngineWork } from "./lifecycle.js";
import { baselineUnanalyzedHistory } from "./repository.js";

const EMOTION_KEYS = new Set<string>([...CE_CORE_DIMENSIONS, ...CE_EMOTIONS]);

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function parseJson(raw: string | null | undefined): Record<string, unknown> {
  try {
    return record(JSON.parse(String(raw || "{}")));
  } catch {
    return {};
  }
}

function clamp(value: unknown, fallback: number, lo: number, hi: number) {
  const num = Number(value);
  return value === undefined || value === null || !Number.isFinite(num) ? fallback : Math.max(lo, Math.min(hi, num));
}

function stringList(raw: unknown, max = 40, maxLength = 120): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const value = String(item ?? "").trim().slice(0, maxLength);
    if (value && !out.includes(value)) out.push(value);
    if (out.length >= max) break;
  }
  return out;
}

function emotionMap(raw: unknown, lo: number, hi: number): Partial<Record<CeEmotionKey, number>> {
  const out: Partial<Record<CeEmotionKey, number>> = {};
  for (const [key, value] of Object.entries(record(raw))) {
    if (!EMOTION_KEYS.has(key)) continue;
    const num = Number(value);
    if (Number.isFinite(num)) out[key as CeEmotionKey] = Math.max(lo, Math.min(hi, num));
  }
  return out;
}

export function engineSettings(settings: Record<string, unknown>): CharacterEngineSettings {
  return normalizeCharacterEngineSettings(settings.characterEngine ?? DEFAULT_CHARACTER_ENGINE_SETTINGS);
}

export function normalizeProfile(characterId: string, raw: unknown, updatedAt: string | null = null): CeCharacterProfile {
  const input = record(raw);
  return {
    characterId,
    enabled: input.enabled !== false,
    subsystems: normalizeCeSubsystemOverrides(input.subsystems),
    traits: normalizeTraits(input.traits, DEFAULT_TRAITS),
    lockedTraits: stringList(input.lockedTraits).filter((item): item is CeTrait => (CE_TRAITS as readonly string[]).includes(item)),
    values: stringList(input.values, 12, 160),
    baseline: emotionMap(input.baseline, -1, 1),
    sensitivity: emotionMap(input.sensitivity, 0.2, 2.5),
    inertia: clamp(input.inertia, 0.35, 0, 1),
    forgiveness: clamp(input.forgiveness, 0.5, 0, 1),
    thinSkin: clamp(input.thinSkin, 0.5, 0, 1),
    updatedAt
  };
}

export function getProfile(characterId: string): CeCharacterProfile {
  const row = db.prepare("SELECT config_json, updated_at FROM ce_profiles WHERE character_id = ?").get(characterId) as { config_json: string; updated_at: string } | undefined;
  return normalizeProfile(characterId, row ? parseJson(row.config_json) : {}, row?.updated_at ?? null);
}

export function saveProfile(characterId: string, patch: unknown): CeCharacterProfile {
  invalidateEngineWork({ characterId });
  const current = getProfile(characterId);
  const merged = { ...current, ...record(patch), characterId };
  const next = normalizeProfile(characterId, merged, now());
  const { characterId: _id, updatedAt: _updated, ...stored } = next;
  db.prepare("INSERT INTO ce_profiles (character_id, config_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(character_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at")
    .run(characterId, JSON.stringify(stored), next.updatedAt);
  return next;
}

export function normalizeSession(chatId: string, raw: unknown, defaults: { enabled: boolean }, updatedAt: string | null = null): CeSessionConfig {
  const input = record(raw);
  const frozenInput = record(input.frozen);
  const frozen: Record<string, string[]> = {};
  for (const [characterId, keys] of Object.entries(frozenInput)) {
    const list = stringList(keys, 80, 160).filter((key) => /^(emotion|relationship|trait)\./.test(key));
    if (list.length) frozen[String(characterId).slice(0, 80)] = list;
  }
  return {
    chatId,
    enabled: typeof input.enabled === "boolean" ? input.enabled : defaults.enabled,
    mode: input.mode === null || input.mode === undefined || input.mode === "" ? null : normalizeCeMode(input.mode),
    lightRp: typeof input.lightRp === "boolean" ? input.lightRp : null,
    subsystems: normalizeCeSubsystemOverrides(input.subsystems),
    absentCharacterIds: stringList(input.absentCharacterIds, 40, 80),
    frozen,
    updatedAt
  };
}

export function getSession(chatId: string, settings: CharacterEngineSettings): CeSessionConfig {
  const row = db.prepare("SELECT config_json, updated_at FROM ce_sessions WHERE chat_id = ?").get(chatId) as { config_json: string; updated_at: string } | undefined;
  return normalizeSession(chatId, row ? parseJson(row.config_json) : {}, { enabled: false }, row?.updated_at ?? null);
}

export function saveSession(chatId: string, patch: unknown, settings: CharacterEngineSettings): CeSessionConfig {
  invalidateEngineWork({ chatId });
  const current = getSession(chatId, settings);
  const next = normalizeSession(chatId, { ...current, ...record(patch) }, { enabled: current.enabled }, now());
  const { chatId: _id, updatedAt: _updated, ...stored } = next;
  db.prepare("INSERT INTO ce_sessions (chat_id, config_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at")
    .run(chatId, JSON.stringify(stored), next.updatedAt);
  if (!current.enabled && next.enabled) baselineUnanalyzedHistory(chatId);
  return next;
}

/** Record the session default when a chat is created while "enable for new chats" is on. */
export function initSessionForNewChat(chatId: string, settings: Record<string, unknown>) {
  const engine = engineSettings(settings);
  if (!engine.enabled || !engine.enableForNewChats) return;
  saveSession(chatId, { enabled: true }, engine);
}

export function effectiveMode(engine: CharacterEngineSettings, session: CeSessionConfig): CeMode {
  return session.mode ?? engine.mode;
}

export function modeCadence(engine: CharacterEngineSettings, mode: CeMode) {
  const defaults = CE_MODE_DEFAULTS[mode];
  return {
    ...defaults,
    analysisEveryTurns: engine.analysisEveryTurns > 0 ? engine.analysisEveryTurns : defaults.analysisEveryTurns,
    reflectionEveryMessages: engine.reflectionEveryMessages > 0 ? engine.reflectionEveryMessages : defaults.reflectionEveryMessages
  };
}

/** A subsystem runs only when global, character and session layers all allow it. */
export function effectiveSubsystems(engine: CharacterEngineSettings, profile: CeCharacterProfile, session: CeSessionConfig): CeSubsystemFlags {
  const out = {} as CeSubsystemFlags;
  for (const key of CE_SUBSYSTEMS) {
    out[key] = engine.subsystems[key] && profile.subsystems[key] !== false && session.subsystems[key] !== false;
  }
  // Reflection and development read memories; without memory they have nothing to work on.
  if (!out.memory) {
    out.reflection = false;
    out.development = false;
  }
  return out;
}

export function anySubsystem(flags: CeSubsystemFlags): boolean {
  return CE_SUBSYSTEMS.some((key) => flags[key]);
}

export function chatModeOf(chatId: string): CeChatMode {
  const scene = db.prepare("SELECT payload FROM rp_scene_state WHERE chat_id = ?").get(chatId) as { payload: string } | undefined;
  const mode = parseJson(scene?.payload).chatMode;
  return mode === "pure_chat" || mode === "light_rp" ? mode : "rp";
}

/** Whether "run in Light RP" applies to this chat: its own choice, else the global default (off). */
export function runsInLightRp(engine: CharacterEngineSettings, session: CeSessionConfig) {
  return session.lightRp ?? engine.runInLightRp;
}

/** Pure Chat never runs the engine; Light RP pauses it unless allowed. Null means the mode allows it. */
export function pausedForMode(engine: CharacterEngineSettings, session: CeSessionConfig, chatMode: CeChatMode): Exclude<CeChatMode, "rp"> | null {
  if (chatMode === "pure_chat") return "pure_chat";
  if (chatMode === "light_rp" && !runsInLightRp(engine, session)) return "light_rp";
  return null;
}

/**
 * Whether a reply written now counts as engine story. Turns in a mode where the
 * engine is paused stay out of later analysis, like Pure Chat turns always did.
 */
export function turnEligibleForEngine(settings: Record<string, unknown>, chatId: string, chatMode: CeChatMode) {
  if (chatMode === "rp") return true;
  if (chatMode === "pure_chat") return false;
  const engine = engineSettings(settings);
  return pausedForMode(engine, getSession(chatId, engine), chatMode) === null;
}

/** Cheap gate used on the hot generation path before any engine query runs. */
export function isEngineActive(settings: Record<string, unknown>, chatId: string): { engine: CharacterEngineSettings; session: CeSessionConfig } | null {
  const raw = record(settings.characterEngine);
  if (raw.enabled !== true) return null;
  const engine = engineSettings(settings);
  const session = getSession(chatId, engine);
  if (!session.enabled) return null;
  if (pausedForMode(engine, session, chatModeOf(chatId))) return null;
  return { engine, session };
}
