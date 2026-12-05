import {
  CE_BELIEF_KINDS,
  CE_CORE_DIMENSIONS,
  CE_EMOTIONS,
  CE_GOAL_KINDS,
  CE_MEMORY_TYPES,
  CE_RELATIONSHIP_DIMENSIONS,
  type CeBeliefKind,
  type CeEmotionKey,
  type CeGoalHorizon,
  type CeGoalKind,
  type CeGoalStatus,
  type CeMemoryType,
  type CeRelationshipDimension,
  type CeSubsystemFlags
} from "../../../src/shared/types/characterEngine.js";
import { normalizeEntity, truncate } from "./text.js";

/*
 * One structured helper request covers all present characters of a batch of
 * new messages (memories, emotions, relationships, beliefs and goals at once).
 * Everything the model returns is validated, clamped and resolved to real IDs
 * here; unknown references and out-of-range values are dropped, never trusted.
 */

const EMOTION_KEYS = new Set<string>([...CE_CORE_DIMENSIONS, ...CE_EMOTIONS]);
const REL_KEYS = new Set<string>(CE_RELATIONSHIP_DIMENSIONS);
const GOAL_STATUS = new Set(["active", "completed", "abandoned", "blocked", "dormant"]);

export interface AnalysisMessage { ref: string; id: string; speaker: string; role: string; content: string; position: number }
export interface AnalysisCharacter {
  id: string;
  name: string;
  present: boolean;
  subsystems: CeSubsystemFlags;
  brief: string;
  notes: { memories: Array<{ ref: string; id: string; text: string }>; beliefs: Array<{ ref: string; id: string; text: string }>; goals: Array<{ ref: string; id: string; text: string }> };
}

export interface AnalysisInput {
  characters: AnalysisCharacter[];
  userName: string;
  recent: Array<{ speaker: string; content: string }>;
  messages: AnalysisMessage[];
  fullSchema: boolean;
}

export interface NormalizedCharacterAnalysis {
  characterId: string;
  perceived: boolean;
  memories: Array<{ type: CeMemoryType; content: string; importance: number; emotionalImpact: number; confidence: number; entities: string[]; tags: string[]; sourceMessageIds: string[]; anchorMessageId: string; contradicts: string[] }>;
  emotions: Array<{ deltas: Partial<Record<CeEmotionKey, number>>; intensity: number; reason: string; tags: string[]; causeKey: string; importance: number; anchorMessageId: string }>;
  relationships: Array<{ targetKey: string; targetName: string; deltas: Partial<Record<CeRelationshipDimension, number>>; interpretation: string; importance: number; anchorMessageId: string }>;
  beliefs: Array<{ subject: string; statement: string; kind: CeBeliefKind; confidence: number; source: string; entities: string[]; anchorMessageId: string }>;
  beliefUpdates: Array<{ beliefId: string; delta: number; evidence: string; statement?: string; retract: boolean; anchorMessageId: string }>;
  goals: Array<{ title: string; description: string; kind: CeGoalKind; horizon: CeGoalHorizon; priority: number; completionCriteria: string; anchorMessageId: string }>;
  goalUpdates: Array<{ goalId: string; status?: CeGoalStatus; priorityDelta: number; progressDelta: number; note: string; anchorMessageId: string }>;
}

export interface NormalizedAnalysis {
  characters: NormalizedCharacterAnalysis[];
  storyMinutes: number;
  scene: string;
  sceneEnded: boolean;
}

export const ANALYSIS_MARKER = "Character state analysis task";

export function buildAnalysisSystemPrompt(fullSchema: boolean): string {
  return [
    `${ANALYSIS_MARKER}. You read NEW messages of an interactive story and record, for each listed character, only what is genuinely new and significant from THAT character's own perspective.`,
    "Rules:",
    "1. Knowledge isolation: a character learns only what they perceived (present and able to see/hear) or were told. Absent characters: perceived=false and nothing else. Private or whispered exchanges are not perceived by others.",
    "2. Skip small talk, greetings, filler and anything already covered by existing notes. Empty arrays are normal and preferred when nothing significant happened.",
    "3. memories: one concise past-tense sentence each, from the character's viewpoint. type: episodic (event), semantic (fact learned), social (about someone), emotional (emotionally significant), prospective (promise, plan, unfinished business). importance 0..1 (0.3 minor, 0.6 notable, 0.9 life-changing). emotional_impact -1..1. confidence 0..1 (lower for hearsay or uncertainty).",
    "4. emotions: only emotions that changed, deltas -1..1 (keys: valence, arousal, dominance, energy, stress, happiness, sadness, anger, fear, anxiety, affection, jealousy, embarrassment, excitement, frustration, loneliness, curiosity, boredom). Mixed feelings are fine. intensity 0..1, short reason, cause = who/what caused it, tags such as insult, teasing, praise, threat, betrayal, kindness, loss, surprise. React as this particular character would, given their temperament.",
    "5. relationships: per person the character interacted with, deltas -1..1 for dimensions that shifted (trust, affection, attachment, respect, attraction, comfort, familiarity, resentment, suspicion, fear, loyalty, rivalry) and interpretation = how the character subjectively read it (may differ from the truth).",
    ...(fullSchema ? [
      "6. beliefs: claims the character now holds. kind: observed (saw it), hearsay (was told; set told_by), assumption, suspicion, secret (knows and hides), world_fact. A lie told to the character is stored as the character believes it.",
      "7. belief_updates: existing belief refs (B..) whose confidence changes because of new evidence; retract=true if abandoned.",
      "8. goals: new desires, intentions, promises, hidden motives, inner conflicts or unfinished business (kind: desire, intention, promise, hidden_motive, inner_conflict, unfinished_business; horizon short|long; priority 0..1). goal_updates: existing goal refs (G..) with new status (active, completed, abandoned, blocked, dormant) or priority/progress deltas."
    ] : []),
    "Each item lists source message refs (m1, m2, ...). contradicts: refs (M..) of existing memories a new memory contradicts.",
    "story_minutes_elapsed: in-story time that passed during the new messages (0 if unclear). scene: a few words naming the current place/situation. scene_ended: true if the scene clearly ended.",
    "Return ONLY a JSON object. Never invent events that are not in the messages."
  ].join("\n");
}

export function buildAnalysisUserPrompt(input: AnalysisInput): string {
  const lines: string[] = [];
  lines.push(`User persona: ${input.userName}`);
  lines.push("Characters:");
  for (const character of input.characters) {
    lines.push(`- ${character.name}${character.present ? "" : " (ABSENT: did not perceive the new messages)"}${character.brief ? `: ${truncate(character.brief, 420)}` : ""}`);
  }
  const notes = input.characters.filter((character) => character.present && (character.notes.memories.length || character.notes.beliefs.length || character.notes.goals.length));
  if (notes.length) {
    lines.push("", "Existing notes (refer to them by ref):");
    for (const character of notes) {
      lines.push(`${character.name}:`);
      for (const item of character.notes.memories) lines.push(`  [${item.ref}] ${truncate(item.text, 200)}`);
      for (const item of character.notes.beliefs) lines.push(`  [${item.ref}] belief: ${truncate(item.text, 200)}`);
      for (const item of character.notes.goals) lines.push(`  [${item.ref}] goal: ${truncate(item.text, 160)}`);
    }
  }
  if (input.recent.length) {
    lines.push("", "Earlier context (already processed, for reference only):");
    for (const message of input.recent) lines.push(`${message.speaker}: ${truncate(message.content, 400)}`);
  }
  lines.push("", "NEW messages to analyze:");
  for (const message of input.messages) lines.push(`[${message.ref}] ${message.speaker}: ${truncate(message.content, 1600)}`);
  return lines.join("\n");
}

const numberMapSchema = { type: "object", additionalProperties: { type: "number" } };
const stringArray = { type: "array", items: { type: "string" } };

export function analysisSchema(fullSchema: boolean): Record<string, unknown> {
  const character: Record<string, unknown> = {
    name: { type: "string" },
    perceived: { type: "boolean" },
    memories: { type: "array", items: { type: "object", properties: {
      type: { type: "string", enum: [...CE_MEMORY_TYPES] }, content: { type: "string" }, importance: { type: "number" },
      emotional_impact: { type: "number" }, confidence: { type: "number" }, entities: stringArray, tags: stringArray, source: stringArray, contradicts: stringArray
    }, required: ["type", "content", "importance"] } },
    emotions: { type: "array", items: { type: "object", properties: {
      deltas: numberMapSchema, intensity: { type: "number" }, reason: { type: "string" }, cause: { type: "string" }, tags: stringArray, source: { type: "string" }
    }, required: ["deltas"] } },
    relationships: { type: "array", items: { type: "object", properties: {
      target: { type: "string" }, deltas: numberMapSchema, interpretation: { type: "string" }, importance: { type: "number" }, source: { type: "string" }
    }, required: ["target", "deltas"] } }
  };
  if (fullSchema) {
    Object.assign(character, {
      beliefs: { type: "array", items: { type: "object", properties: {
        subject: { type: "string" }, statement: { type: "string" }, kind: { type: "string", enum: [...CE_BELIEF_KINDS] }, confidence: { type: "number" },
        told_by: { type: "string" }, entities: stringArray, source: stringArray
      }, required: ["statement", "kind"] } },
      belief_updates: { type: "array", items: { type: "object", properties: {
        ref: { type: "string" }, confidence_delta: { type: "number" }, evidence: { type: "string" }, new_statement: { type: "string" }, retract: { type: "boolean" }, source: { type: "string" }
      }, required: ["ref"] } },
      goals: { type: "array", items: { type: "object", properties: {
        title: { type: "string" }, description: { type: "string" }, kind: { type: "string", enum: [...CE_GOAL_KINDS] }, horizon: { type: "string", enum: ["short", "long"] },
        priority: { type: "number" }, completion: { type: "string" }, source: { type: "string" }
      }, required: ["title", "kind"] } },
      goal_updates: { type: "array", items: { type: "object", properties: {
        ref: { type: "string" }, status: { type: "string" }, priority_delta: { type: "number" }, progress_delta: { type: "number" }, note: { type: "string" }, source: { type: "string" }
      }, required: ["ref"] } }
    });
  }
  return {
    type: "object",
    properties: {
      characters: { type: "array", items: { type: "object", properties: character, required: ["name", "perceived"] } },
      story_minutes_elapsed: { type: "number" },
      scene: { type: "string" },
      scene_ended: { type: "boolean" }
    },
    required: ["characters"]
  };
}

function arr(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : [];
}

function obj(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function num(raw: unknown, fallback: number, lo: number, hi: number): number {
  const value = Number(raw);
  return raw === undefined || raw === null || raw === "" || !Number.isFinite(value) ? fallback : Math.max(lo, Math.min(hi, value));
}

function str(raw: unknown, max: number): string {
  return typeof raw === "string" ? truncate(raw, max) : "";
}

function strList(raw: unknown, max: number, maxLength = 60): string[] {
  const out: string[] = [];
  for (const item of arr(raw)) {
    const value = str(item, maxLength);
    if (value && !out.includes(value)) out.push(value);
    if (out.length >= max) break;
  }
  return out;
}

export interface ResolveContext {
  userName: string;
  /** lower-cased participant names → character id */
  participants: Map<string, string>;
  minImportance: number;
}

/** Map a person's name to a stable entity key: user, char:<id> or npc:<name>. */
export function entityKey(name: string, ctx: ResolveContext): { key: string; name: string } | null {
  const value = normalizeEntity(name);
  if (!value) return null;
  const user = normalizeEntity(ctx.userName);
  if (value === "user" || value === "{{user}}" || value === user || (user && user.split(" ")[0] === value)) return { key: "user", name: ctx.userName };
  for (const [participant, id] of ctx.participants) {
    if (value === participant || participant.split(" ")[0] === value) return { key: `char:${id}`, name: name.trim() };
  }
  return { key: `npc:${value.slice(0, 60)}`, name: name.trim().slice(0, 60) };
}

function matchCharacter(name: unknown, characters: AnalysisCharacter[]): AnalysisCharacter | null {
  const value = normalizeEntity(String(name || ""));
  if (!value) return null;
  return characters.find((character) => normalizeEntity(character.name) === value)
    ?? characters.find((character) => normalizeEntity(character.name).split(" ")[0] === value.split(" ")[0])
    ?? null;
}

/** Validate a helper reply. Unknown characters, refs and enum values are dropped. */
export function normalizeAnalysis(raw: Record<string, unknown>, input: AnalysisInput, ctx: ResolveContext): NormalizedAnalysis {
  const messageIds = new Map(input.messages.map((message) => [message.ref.toLowerCase(), message.id]));
  const lastMessageId = input.messages[input.messages.length - 1]?.id ?? "";
  const anchorOf = (source: unknown): string => {
    const refs = Array.isArray(source) ? source : [source];
    const ids = refs.map((ref) => messageIds.get(String(ref || "").trim().toLowerCase())).filter((id): id is string => Boolean(id));
    if (!ids.length) return lastMessageId;
    // Anchor to the latest supporting message so the item disappears if that message does.
    return input.messages.filter((message) => ids.includes(message.id)).pop()?.id ?? lastMessageId;
  };
  const sourcesOf = (source: unknown): string[] => {
    const refs = Array.isArray(source) ? source : [source];
    const ids = refs.map((ref) => messageIds.get(String(ref || "").trim().toLowerCase())).filter((id): id is string => Boolean(id));
    return ids.length ? [...new Set(ids)] : [lastMessageId];
  };
  const seen = new Set<string>();
  const characters: NormalizedCharacterAnalysis[] = [];
  for (const rawCharacter of arr(raw.characters).slice(0, 12)) {
    const entry = obj(rawCharacter);
    const character = matchCharacter(entry.name, input.characters);
    if (!character || seen.has(character.id)) continue;
    seen.add(character.id);
    const perceived = character.present && entry.perceived !== false;
    const result: NormalizedCharacterAnalysis = { characterId: character.id, perceived, memories: [], emotions: [], relationships: [], beliefs: [], beliefUpdates: [], goals: [], goalUpdates: [] };
    characters.push(result);
    if (!perceived) continue;
    const memoryRefs = new Map(character.notes.memories.map((item) => [item.ref.toLowerCase(), item.id]));
    const beliefRefs = new Map(character.notes.beliefs.map((item) => [item.ref.toLowerCase(), item.id]));
    const goalRefs = new Map(character.notes.goals.map((item) => [item.ref.toLowerCase(), item.id]));
    const flags = character.subsystems;
    const selfName = normalizeEntity(character.name);

    if (flags.memory) {
      for (const item of arr(entry.memories).slice(0, 6)) {
        const m = obj(item);
        const type = (CE_MEMORY_TYPES as readonly string[]).includes(String(m.type)) ? m.type as CeMemoryType : "episodic";
        const content = str(m.content, 400);
        const importance = num(m.importance, 0.5, 0, 1);
        if (!content || importance < ctx.minImportance || type === "reflective") continue;
        result.memories.push({
          type, content, importance,
          emotionalImpact: num(m.emotional_impact, 0, -1, 1),
          confidence: num(m.confidence, 0.9, 0.05, 1),
          entities: strList(m.entities, 8),
          tags: strList(m.tags, 8, 40).map((tag) => tag.toLowerCase()),
          sourceMessageIds: sourcesOf(m.source),
          anchorMessageId: anchorOf(m.source),
          contradicts: arr(m.contradicts).map((ref) => memoryRefs.get(String(ref).toLowerCase())).filter((id): id is string => Boolean(id))
        });
        if (result.memories.length >= 4) break;
      }
    }
    if (flags.emotions) {
      for (const item of arr(entry.emotions).slice(0, 3)) {
        const e = obj(item);
        const deltas: Partial<Record<CeEmotionKey, number>> = {};
        for (const [key, value] of Object.entries(obj(e.deltas))) {
          const delta = Number(value);
          if (EMOTION_KEYS.has(key) && Number.isFinite(delta) && delta !== 0) deltas[key as CeEmotionKey] = Math.max(-1, Math.min(1, delta));
        }
        if (!Object.keys(deltas).length) continue;
        const cause = entityKey(str(e.cause, 60), ctx);
        result.emotions.push({
          deltas,
          intensity: num(e.intensity, 0.5, 0, 1),
          reason: str(e.reason, 240),
          tags: strList(e.tags, 6, 30).map((tag) => tag.toLowerCase()),
          causeKey: cause && normalizeEntity(cause.name) !== selfName ? cause.key : "",
          importance: num(e.intensity, 0.5, 0, 1),
          anchorMessageId: anchorOf(e.source)
        });
      }
    }
    if (flags.relationships) {
      for (const item of arr(entry.relationships).slice(0, 6)) {
        const r = obj(item);
        const target = entityKey(str(r.target, 60), ctx);
        if (!target || normalizeEntity(target.name) === selfName || target.key === `char:${character.id}`) continue;
        const deltas: Partial<Record<CeRelationshipDimension, number>> = {};
        for (const [key, value] of Object.entries(obj(r.deltas))) {
          const delta = Number(value);
          if (REL_KEYS.has(key) && Number.isFinite(delta) && delta !== 0) deltas[key as CeRelationshipDimension] = Math.max(-1, Math.min(1, delta));
        }
        if (!Object.keys(deltas).length) continue;
        result.relationships.push({ targetKey: target.key, targetName: target.name, deltas, interpretation: str(r.interpretation, 240), importance: num(r.importance, 0.5, 0, 1), anchorMessageId: anchorOf(r.source) });
      }
    }
    if (!input.fullSchema) continue;
    if (flags.beliefs) {
      for (const item of arr(entry.beliefs).slice(0, 6)) {
        const b = obj(item);
        const statement = str(b.statement, 300);
        if (!statement) continue;
        const kind = (CE_BELIEF_KINDS as readonly string[]).includes(String(b.kind)) ? b.kind as CeBeliefKind : "assumption";
        result.beliefs.push({
          subject: str(b.subject, 80), statement, kind,
          confidence: num(b.confidence, kind === "observed" ? 0.85 : kind === "hearsay" ? 0.6 : 0.5, 0.05, 1),
          source: str(b.told_by, 60), entities: strList(b.entities, 8), anchorMessageId: anchorOf(b.source)
        });
        if (result.beliefs.length >= 4) break;
      }
      for (const item of arr(entry.belief_updates).slice(0, 6)) {
        const u = obj(item);
        const beliefId = beliefRefs.get(String(u.ref || "").toLowerCase());
        if (!beliefId) continue;
        const statement = str(u.new_statement, 300);
        result.beliefUpdates.push({ beliefId, delta: num(u.confidence_delta, 0, -0.6, 0.6), evidence: str(u.evidence, 240), statement: statement || undefined, retract: u.retract === true, anchorMessageId: anchorOf(u.source) });
      }
    }
    if (flags.goals) {
      for (const item of arr(entry.goals).slice(0, 4)) {
        const g = obj(item);
        const title = str(g.title, 160);
        if (!title) continue;
        result.goals.push({
          title, description: str(g.description, 300),
          kind: (CE_GOAL_KINDS as readonly string[]).includes(String(g.kind)) ? g.kind as CeGoalKind : "intention",
          horizon: g.horizon === "long" ? "long" : "short",
          priority: num(g.priority, 0.5, 0, 1), completionCriteria: str(g.completion, 200), anchorMessageId: anchorOf(g.source)
        });
        if (result.goals.length >= 3) break;
      }
      for (const item of arr(entry.goal_updates).slice(0, 6)) {
        const u = obj(item);
        const goalId = goalRefs.get(String(u.ref || "").toLowerCase());
        if (!goalId) continue;
        const status = GOAL_STATUS.has(String(u.status)) ? u.status as CeGoalStatus : undefined;
        result.goalUpdates.push({ goalId, status, priorityDelta: num(u.priority_delta, 0, -0.5, 0.5), progressDelta: num(u.progress_delta, 0, -1, 1), note: str(u.note, 200), anchorMessageId: anchorOf(u.source) });
      }
    }
  }
  return {
    characters,
    storyMinutes: num(raw.story_minutes_elapsed, 0, 0, 60 * 24 * 365),
    scene: str(raw.scene, 80),
    sceneEnded: raw.scene_ended === true
  };
}
