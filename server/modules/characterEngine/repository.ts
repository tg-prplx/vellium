import { createHash } from "crypto";
import { db, newId, now } from "../../db.js";
import { invalidateEngineWork } from "./lifecycle.js";
import type {
  CeBelief,
  CeBeliefKind,
  CeBeliefTruth,
  CeEvent,
  CeEventKind,
  CeGoal,
  CeGoalHorizon,
  CeGoalKind,
  CeGoalStatus,
  CeMemory,
  CeMemoryOrigin,
  CeMemoryQuery,
  CeMemoryStatus,
  CeMemoryType,
  CeRetrievalTrace,
  CeRunSummary
} from "../../../src/shared/types/characterEngine.js";

/*
 * Persistence for the character engine. Every derived row is anchored to the
 * message whose acceptance produced it. A row is visible in a branch only
 * while that message is visible (deleted = 0), so regenerated (stashed),
 * deleted or other-branch messages never leak state. Rows without an anchor
 * (manual edits) are ordered by their stored position.
 */

export const VISIBLE_SQL = (alias: string) => `(${alias}.anchor_message_id IS NULL OR (m.deleted = 0 AND m.ce_eligible = 1 AND m.chat_id = ${alias}.chat_id AND m.branch_id = ${alias}.branch_id))`;

function parseList(raw: string | null | undefined): string[] {
  try {
    const value = JSON.parse(String(raw || "[]"));
    return Array.isArray(value) ? value.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function parseObject(raw: string | null | undefined): Record<string, unknown> {
  try {
    const value = JSON.parse(String(raw || "{}"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function contentHash(text: string): string {
  return createHash("sha256").update(String(text || "").trim().toLowerCase().replace(/\s+/g, " ")).digest("hex");
}

export interface Scope {
  chatId: string;
  branchId: string;
  characterId: string;
}

// ---------------------------------------------------------------- memories

interface MemoryRow {
  id: string; chat_id: string; branch_id: string; character_id: string; type: string; content: string; content_hash: string;
  importance: number; emotional_impact: number; confidence: number; entities_json: string; tags_json: string;
  source_message_ids_json: string; source_memory_ids_json: string; contradicts_json: string; anchor_message_id: string | null; position: number;
  scene_label: string; origin: string; status: string; pinned: number; resolved: number; consolidated_into: string | null;
  recall_count: number; last_recalled_at: string | null; created_at: string; updated_at: string; pos?: number;
}

function mapMemory(row: MemoryRow): CeMemory {
  return {
    id: row.id,
    chatId: row.chat_id,
    branchId: row.branch_id,
    characterId: row.character_id,
    type: row.type as CeMemoryType,
    content: row.content,
    importance: row.importance,
    emotionalImpact: row.emotional_impact,
    confidence: row.confidence,
    entities: parseList(row.entities_json),
    tags: parseList(row.tags_json),
    sourceMessageIds: parseList(row.source_message_ids_json),
    sourceMemoryIds: parseList(row.source_memory_ids_json),
    contradicts: parseList(row.contradicts_json),
    anchorMessageId: row.anchor_message_id,
    position: Number(row.pos ?? row.position) || 0,
    sceneLabel: row.scene_label || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRecalledAt: row.last_recalled_at,
    recallCount: row.recall_count,
    pinned: row.pinned === 1,
    status: row.status as CeMemoryStatus,
    origin: row.origin as CeMemoryOrigin,
    consolidatedInto: row.consolidated_into,
    resolved: row.resolved === 1
  };
}

export interface NewMemory {
  type: CeMemoryType;
  content: string;
  importance: number;
  emotionalImpact: number;
  confidence: number;
  entities: string[];
  tags: string[];
  sourceMessageIds: string[];
  sourceMemoryIds?: string[];
  contradicts?: string[];
  anchorMessageId: string | null;
  position: number;
  sceneLabel?: string;
  origin: CeMemoryOrigin;
  pinned?: boolean;
}

function upsertMemoryFts(id: string, content: string) {
  try {
    db.prepare("DELETE FROM ce_memory_fts WHERE memory_id = ?").run(id);
    db.prepare("INSERT INTO ce_memory_fts (memory_id, content) VALUES (?, ?)").run(id, content);
  } catch {
    // FTS5 is optional.
  }
}

function deleteMemoryFts(ids: string[]) {
  if (!ids.length) return;
  try {
    const stmt = db.prepare("DELETE FROM ce_memory_fts WHERE memory_id = ?");
    for (const id of ids) stmt.run(id);
  } catch {
    // FTS5 is optional.
  }
}

export function insertMemory(scope: Scope, input: NewMemory): CeMemory {
  const id = newId();
  const ts = now();
  db.prepare(`INSERT INTO ce_memories (id, chat_id, branch_id, character_id, type, content, content_hash, importance, emotional_impact, confidence,
    entities_json, tags_json, source_message_ids_json, source_memory_ids_json, contradicts_json, anchor_message_id, position, scene_label, origin, status, pinned,
    created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`).run(
    id, scope.chatId, scope.branchId, scope.characterId, input.type, input.content, contentHash(input.content),
    input.importance, input.emotionalImpact, input.confidence, JSON.stringify(input.entities), JSON.stringify(input.tags),
    JSON.stringify(input.sourceMessageIds), JSON.stringify(input.sourceMemoryIds || []), JSON.stringify(input.contradicts || []), input.anchorMessageId, input.position,
    input.sceneLabel || "", input.origin, input.pinned ? 1 : 0, ts, ts
  );
  upsertMemoryFts(id, input.content);
  return getMemory(id)!;
}

export function getMemory(id: string): CeMemory | null {
  const row = db.prepare("SELECT * FROM ce_memories WHERE id = ?").get(id) as MemoryRow | undefined;
  return row ? mapMemory(row) : null;
}

const MEMORY_SELECT = `SELECT mem.*, COALESCE(m.sort_order, mem.position) AS pos FROM ce_memories mem
  LEFT JOIN messages m ON m.id = mem.anchor_message_id`;

export function hasMemoryContent(scope: Scope, content: string, uptoPosition = Number.MAX_SAFE_INTEGER): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM ce_memories mem LEFT JOIN messages m ON m.id = mem.anchor_message_id
    WHERE mem.chat_id = ? AND mem.branch_id = ? AND mem.character_id = ? AND mem.content_hash = ?
      AND ${VISIBLE_SQL("mem")} AND COALESCE(m.sort_order, mem.position) <= ? LIMIT 1`).get(scope.chatId, scope.branchId, scope.characterId, contentHash(content), uptoPosition));
}

/** Visible memories of a character in a branch; `statuses` defaults to active + contested. */
export function listVisibleMemories(scope: Scope, statuses: CeMemoryStatus[] = ["active", "contested"]): CeMemory[] {
  const placeholders = statuses.map(() => "?").join(",");
  const rows = db.prepare(`${MEMORY_SELECT}
    WHERE mem.chat_id = ? AND mem.branch_id = ? AND mem.character_id = ? AND mem.status IN (${placeholders}) AND ${VISIBLE_SQL("mem")}
    ORDER BY pos ASC, mem.created_at ASC`).all(scope.chatId, scope.branchId, scope.characterId, ...statuses) as MemoryRow[];
  return withContestedFlags(rows.map(mapMemory));
}

/** A memory contradicted by another visible memory reads as contested (derived, so branch-safe). */
export function withContestedFlags(memories: CeMemory[]): CeMemory[] {
  const contradicted = new Set(memories.flatMap((memory) => memory.contradicts));
  return memories.map((memory) => memory.status === "active" && contradicted.has(memory.id) ? { ...memory, status: "contested" as const } : memory);
}

export function countVisibleMemories(scope: Scope, statuses: CeMemoryStatus[] = ["active", "contested"]): number {
  const placeholders = statuses.map(() => "?").join(",");
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ce_memories mem LEFT JOIN messages m ON m.id = mem.anchor_message_id
    WHERE mem.chat_id = ? AND mem.branch_id = ? AND mem.character_id = ? AND mem.status IN (${placeholders}) AND ${VISIBLE_SQL("mem")}`)
    .get(scope.chatId, scope.branchId, scope.characterId, ...statuses) as { n: number };
  return row.n;
}

/** `contestedIds`: contested is derived, so that filter is resolved by the caller into active ids. */
export function queryMemories(scope: Scope, query: CeMemoryQuery, contestedIds?: string[]): { items: CeMemory[]; total: number } {
  const where = ["mem.chat_id = ?", "mem.branch_id = ?", "mem.character_id = ?", VISIBLE_SQL("mem")];
  const params: unknown[] = [scope.chatId, scope.branchId, scope.characterId];
  if (query.type) { where.push("mem.type = ?"); params.push(query.type); }
  if (query.status === "contested") {
    const ids = (contestedIds ?? []).slice(0, 900);
    where.push(ids.length ? `mem.status = 'active' AND mem.id IN (${ids.map(() => "?").join(",")})` : "0");
    params.push(...ids);
  } else if (query.status && query.status !== "all") { where.push("mem.status = ?"); params.push(query.status); }
  else if (!query.status) { where.push("mem.status IN ('active', 'contested', 'archived')"); }
  if (query.pinned) where.push("mem.pinned = 1");
  if (query.q && query.q.trim()) {
    where.push("(mem.content LIKE ? OR mem.tags_json LIKE ? OR mem.entities_json LIKE ?)");
    const like = `%${query.q.trim().slice(0, 120)}%`;
    params.push(like, like, like);
  }
  const clause = where.join(" AND ");
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM ce_memories mem LEFT JOIN messages m ON m.id = mem.anchor_message_id WHERE ${clause}`).get(...params) as { n: number }).n;
  const limit = Math.max(1, Math.min(200, Math.floor(Number(query.limit) || 50)));
  const offset = Math.max(0, Math.floor(Number(query.offset) || 0));
  const rows = db.prepare(`${MEMORY_SELECT} WHERE ${clause} ORDER BY mem.pinned DESC, pos DESC, mem.created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as MemoryRow[];
  return { items: rows.map(mapMemory), total };
}

/** BM25 lexical candidates restricted to visible memories of the scope. */
export function lexicalMemoryCandidates(scope: Scope, ftsQuery: string, limit: number): Array<{ id: string; rank: number }> {
  if (!ftsQuery) return [];
  try {
    return db.prepare(`SELECT mem.id AS id, bm25(ce_memory_fts) AS rank FROM ce_memory_fts
      JOIN ce_memories mem ON mem.id = ce_memory_fts.memory_id
      LEFT JOIN messages m ON m.id = mem.anchor_message_id
      WHERE ce_memory_fts MATCH ? AND mem.chat_id = ? AND mem.branch_id = ? AND mem.character_id = ?
        AND mem.status IN ('active', 'contested') AND ${VISIBLE_SQL("mem")}
      ORDER BY rank ASC LIMIT ?`).all(ftsQuery, scope.chatId, scope.branchId, scope.characterId, limit) as Array<{ id: string; rank: number }>;
  } catch {
    return [];
  }
}

/** Bound every candidate lane in SQL before loading content or vectors. */
export function retrievalMemoryCandidates(scope: Scope, lexicalIds: string[], limit = 256, uptoPosition = Number.MAX_SAFE_INTEGER): CeMemory[] {
  const maximum = Math.max(1, Math.min(512, Math.floor(limit)));
  const where = `mem.chat_id = ? AND mem.branch_id = ? AND mem.character_id = ?
    AND mem.status IN ('active', 'contested') AND ${VISIBLE_SQL("mem")} AND COALESCE(m.sort_order, mem.position) <= ?`;
  const quota = Math.max(1, Math.floor(maximum / 5));
  const ids = new Set(lexicalIds.slice(0, quota));
  for (const order of ["mem.pinned DESC, mem.importance DESC", "(mem.resolved = 0 AND mem.type = 'prospective') DESC, mem.importance DESC", "mem.importance DESC, mem.position ASC", "mem.position DESC"]) {
    const rows = db.prepare(`SELECT mem.id FROM ce_memories mem LEFT JOIN messages m ON m.id = mem.anchor_message_id
      WHERE ${where} ORDER BY ${order}, mem.id LIMIT ?`).all(scope.chatId, scope.branchId, scope.characterId, uptoPosition, quota) as Array<{ id: string }>;
    for (const row of rows) if (ids.size < maximum) ids.add(row.id);
  }
  if (!ids.size) return [];
  const rows = db.prepare(`${MEMORY_SELECT} WHERE ${where} AND mem.id IN (${[...ids].map(() => "?").join(",")}) LIMIT ?`)
    .all(scope.chatId, scope.branchId, scope.characterId, uptoPosition, ...ids, maximum) as MemoryRow[];
  // Contradictions outside the candidate window must not disappear.
  const contested = db.prepare(`SELECT DISTINCT j.value AS id FROM ce_memories mem
    LEFT JOIN messages m ON m.id = mem.anchor_message_id, json_each(mem.contradicts_json) j
    WHERE ${where} AND j.value IN (${[...ids].map(() => "?").join(",")})`)
    .all(scope.chatId, scope.branchId, scope.characterId, uptoPosition, ...ids) as Array<{ id: string }>;
  const contradicted = new Set(contested.map((row) => row.id));
  return rows.map(mapMemory).map((memory) => contradicted.has(memory.id) ? { ...memory, status: "contested" } : memory);
}

export function latestMemoryScene(scope: Scope): string {
  const row = db.prepare(`SELECT mem.scene_label FROM ce_memories mem LEFT JOIN messages m ON m.id = mem.anchor_message_id
    WHERE mem.chat_id = ? AND mem.branch_id = ? AND mem.character_id = ? AND mem.scene_label != ''
      AND mem.status IN ('active', 'contested') AND ${VISIBLE_SQL("mem")} ORDER BY mem.position DESC LIMIT 1`)
    .get(scope.chatId, scope.branchId, scope.characterId) as { scene_label: string } | undefined;
  return row?.scene_label ?? "";
}

export interface MemoryPatch {
  content?: string;
  type?: CeMemoryType;
  importance?: number;
  emotionalImpact?: number;
  confidence?: number;
  tags?: string[];
  entities?: string[];
  pinned?: boolean;
  status?: CeMemoryStatus;
  resolved?: boolean;
}

export function updateMemory(id: string, patch: MemoryPatch): CeMemory | null {
  const current = getMemory(id);
  if (!current) return null;
  const next = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) } as CeMemory;
  db.prepare(`UPDATE ce_memories SET content = ?, content_hash = ?, type = ?, importance = ?, emotional_impact = ?, confidence = ?, tags_json = ?,
    entities_json = ?, pinned = ?, status = ?, resolved = ?, updated_at = ? WHERE id = ?`).run(
    next.content, contentHash(next.content), next.type, next.importance, next.emotionalImpact, next.confidence, JSON.stringify(next.tags),
    JSON.stringify(next.entities), next.pinned ? 1 : 0, next.status, next.resolved ? 1 : 0, now(), id
  );
  if (patch.content !== undefined) upsertMemoryFts(id, next.content);
  return getMemory(id);
}

export function deleteMemory(id: string): boolean {
  const result = db.prepare("DELETE FROM ce_memories WHERE id = ?").run(id);
  deleteMemoryFts([id]);
  return result.changes > 0;
}

export function markRecalled(ids: string[]) {
  if (!ids.length) return;
  const stmt = db.prepare("UPDATE ce_memories SET recall_count = recall_count + 1, last_recalled_at = ? WHERE id = ?");
  const ts = now();
  db.transaction(() => { for (const id of ids) stmt.run(ts, id); })();
}

export function setMemoryStatus(ids: string[], status: CeMemoryStatus, consolidatedInto: string | null = null) {
  if (!ids.length) return;
  const stmt = db.prepare("UPDATE ce_memories SET status = ?, consolidated_into = COALESCE(?, consolidated_into), updated_at = ? WHERE id = ?");
  const ts = now();
  db.transaction(() => { for (const id of ids) stmt.run(status, consolidatedInto, ts, id); })();
}

// ---------------------------------------------------------------- events

interface EventRow {
  seq: number; id: string; chat_id: string; branch_id: string; character_id: string; kind: string; target: string;
  payload_json: string; reason: string; importance: number; anchor_message_id: string | null; position: number;
  idempotency_key: string; reverted: number; created_at: string; pos?: number;
}

function mapEvent(row: EventRow): CeEvent {
  return {
    id: row.id,
    seq: row.seq,
    characterId: row.character_id,
    kind: row.kind as CeEventKind,
    target: row.target,
    payload: parseObject(row.payload_json),
    reason: row.reason,
    importance: row.importance,
    anchorMessageId: row.anchor_message_id,
    position: Number(row.pos ?? row.position) || 0,
    reverted: row.reverted === 1,
    createdAt: row.created_at
  };
}

export interface NewEvent {
  kind: CeEventKind;
  target?: string;
  payload: Record<string, unknown>;
  reason?: string;
  importance?: number;
  anchorMessageId: string | null;
  position: number;
  idempotencyKey: string;
}

/** Idempotent: a repeated key (re-analysis, retried job) is ignored. */
export function insertEvent(scope: Scope, input: NewEvent): boolean {
  const result = db.prepare(`INSERT OR IGNORE INTO ce_events (id, chat_id, branch_id, character_id, kind, target, payload_json, reason, importance,
    anchor_message_id, position, idempotency_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    newId(), scope.chatId, scope.branchId, scope.characterId, input.kind, input.target || "", JSON.stringify(input.payload),
    String(input.reason || "").slice(0, 400), Number(input.importance) || 0, input.anchorMessageId, input.position, input.idempotencyKey, now()
  );
  return result.changes > 0;
}

const EVENT_SELECT = `SELECT e.*, COALESCE(m.sort_order, e.position) AS pos FROM ce_events e LEFT JOIN messages m ON m.id = e.anchor_message_id`;

export function listVisibleEvents(scope: Scope, options: { kinds?: CeEventKind[]; includeReverted?: boolean; afterPosition?: number; uptoPosition?: number } = {}): CeEvent[] {
  const where = ["e.chat_id = ?", "e.branch_id = ?", "e.character_id = ?", VISIBLE_SQL("e")];
  const params: unknown[] = [scope.chatId, scope.branchId, scope.characterId];
  if (!options.includeReverted) where.push("e.reverted = 0");
  if (options.kinds?.length) { where.push(`e.kind IN (${options.kinds.map(() => "?").join(",")})`); params.push(...options.kinds); }
  let having = "";
  if (options.afterPosition !== undefined) having += ` AND pos > ${Math.floor(options.afterPosition)}`;
  if (options.uptoPosition !== undefined) having += ` AND pos <= ${Math.floor(options.uptoPosition)}`;
  const rows = db.prepare(`SELECT * FROM (${EVENT_SELECT} WHERE ${where.join(" AND ")}) WHERE 1 = 1${having} ORDER BY pos ASC, seq ASC`).all(...params) as EventRow[];
  return rows.map(mapEvent);
}

/** Cheap fingerprint of the visible event set up to a position, used to validate snapshots. */
export function eventFingerprint(scope: Scope, uptoPosition: number): string {
  const row = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(seq), 0) AS s FROM (${EVENT_SELECT}
    WHERE e.chat_id = ? AND e.branch_id = ? AND e.character_id = ? AND e.reverted = 0 AND ${VISIBLE_SQL("e")}) WHERE pos <= ?`)
    .get(scope.chatId, scope.branchId, scope.characterId, uptoPosition) as { n: number; s: number };
  return `${row.n}:${row.s}`;
}

export function getEvent(id: string): CeEvent | null {
  const row = db.prepare("SELECT * FROM ce_events WHERE id = ?").get(id) as EventRow | undefined;
  return row ? mapEvent(row) : null;
}

export function setEventReverted(id: string, reverted: boolean): boolean {
  return db.prepare("UPDATE ce_events SET reverted = ? WHERE id = ?").run(reverted ? 1 : 0, id).changes > 0;
}

export function revertEventsOfKinds(scope: Scope, kinds: CeEventKind[]): number {
  if (!kinds.length) return 0;
  return db.prepare(`UPDATE ce_events SET reverted = 1 WHERE chat_id = ? AND branch_id = ? AND character_id = ? AND kind IN (${kinds.map(() => "?").join(",")})`)
    .run(scope.chatId, scope.branchId, scope.characterId, ...kinds).changes;
}

// ---------------------------------------------------------------- beliefs

interface BeliefRow {
  id: string; chat_id: string; branch_id: string; character_id: string; subject: string; statement: string; kind: string;
  confidence: number; source: string; entities_json: string; truth: string; status: string; anchor_message_id: string | null;
  position: number; created_at: string; updated_at: string;
}

export interface NewBelief {
  subject: string; statement: string; kind: CeBeliefKind; confidence: number; source: string; entities: string[];
  truth?: CeBeliefTruth; anchorMessageId: string | null; position: number;
}

export function insertBelief(scope: Scope, input: NewBelief): string {
  const id = newId();
  const ts = now();
  db.prepare(`INSERT INTO ce_beliefs (id, chat_id, branch_id, character_id, subject, statement, kind, confidence, source, entities_json, truth,
    anchor_message_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, scope.chatId, scope.branchId, scope.characterId, input.subject, input.statement, input.kind, input.confidence, input.source,
    JSON.stringify(input.entities), input.truth || "unknown", input.anchorMessageId, input.position, ts, ts
  );
  return id;
}

/** Visible beliefs with confidence/statement folded from their visible update events. */
export function listBeliefs(scope: Scope, uptoPosition = Number.MAX_SAFE_INTEGER): CeBelief[] {
  const rows = db.prepare(`SELECT b.* FROM ce_beliefs b LEFT JOIN messages m ON m.id = b.anchor_message_id
    WHERE b.chat_id = ? AND b.branch_id = ? AND b.character_id = ? AND ${VISIBLE_SQL("b")} AND COALESCE(m.sort_order, b.position) <= ? ORDER BY b.position ASC, b.created_at ASC`)
    .all(scope.chatId, scope.branchId, scope.characterId, uptoPosition) as BeliefRow[];
  const events = listVisibleEvents(scope, { kinds: ["belief"], uptoPosition });
  const byTarget = new Map<string, CeEvent[]>();
  for (const event of events) byTarget.set(event.target, [...(byTarget.get(event.target) || []), event]);
  return rows.map((row) => {
    let confidence = row.confidence;
    let statement = row.statement;
    let status: CeBelief["status"] = row.status === "retracted" ? "retracted" : "active";
    const history: CeBelief["history"] = [];
    const contradictions: string[] = [];
    for (const event of byTarget.get(row.id) || []) {
      const delta = Number(event.payload.delta) || 0;
      confidence = Math.max(0, Math.min(1, confidence + delta));
      if (typeof event.payload.statement === "string" && event.payload.statement) statement = event.payload.statement;
      if (event.payload.retract === true) status = "retracted";
      if (typeof event.payload.evidence === "string" && event.payload.evidence && delta < 0) contradictions.push(event.payload.evidence);
      history.push({ eventId: event.id, delta, note: event.reason, statement: typeof event.payload.statement === "string" ? event.payload.statement : undefined, at: event.createdAt });
    }
    if (confidence <= 0.05) status = "retracted";
    return {
      id: row.id, characterId: row.character_id, subject: row.subject, statement, kind: row.kind as CeBeliefKind, confidence,
      baseConfidence: row.confidence, source: row.source, entities: parseList(row.entities_json), truth: row.truth as CeBeliefTruth,
      status, anchorMessageId: row.anchor_message_id, createdAt: row.created_at, history, contradictions
    };
  });
}

export function updateBeliefRow(id: string, patch: { statement?: string; subject?: string; kind?: CeBeliefKind; confidence?: number; truth?: CeBeliefTruth; status?: "active" | "retracted"; source?: string }): boolean {
  const row = db.prepare("SELECT * FROM ce_beliefs WHERE id = ?").get(id) as BeliefRow | undefined;
  if (!row) return false;
  db.prepare("UPDATE ce_beliefs SET statement = ?, subject = ?, kind = ?, confidence = ?, truth = ?, status = ?, source = ?, updated_at = ? WHERE id = ?").run(
    patch.statement ?? row.statement, patch.subject ?? row.subject, patch.kind ?? row.kind, patch.confidence ?? row.confidence,
    patch.truth ?? row.truth, patch.status ?? row.status, patch.source ?? row.source, now(), id
  );
  if (patch.confidence !== undefined || patch.statement !== undefined || patch.status !== undefined) {
    db.prepare("UPDATE ce_events SET reverted = 1 WHERE kind = 'belief' AND target = ?").run(id);
  }
  return true;
}

export function getBeliefScope(id: string): (Scope & { id: string }) | null {
  const row = db.prepare("SELECT id, chat_id, branch_id, character_id FROM ce_beliefs WHERE id = ?").get(id) as { id: string; chat_id: string; branch_id: string; character_id: string } | undefined;
  return row ? { id: row.id, chatId: row.chat_id, branchId: row.branch_id, characterId: row.character_id } : null;
}

export function deleteBelief(id: string): boolean {
  return db.transaction(() => {
    db.prepare("DELETE FROM ce_events WHERE kind = 'belief' AND target = ?").run(id);
    return db.prepare("DELETE FROM ce_beliefs WHERE id = ?").run(id).changes > 0;
  })();
}

// ---------------------------------------------------------------- goals

interface GoalRow {
  id: string; chat_id: string; branch_id: string; character_id: string; title: string; description: string; kind: string; horizon: string;
  priority: number; status: string; completion_criteria: string; anchor_message_id: string | null; position: number; created_at: string; updated_at: string;
}

export interface NewGoal {
  title: string; description: string; kind: CeGoalKind; horizon: CeGoalHorizon; priority: number; completionCriteria: string;
  anchorMessageId: string | null; position: number;
}

export function insertGoal(scope: Scope, input: NewGoal): string {
  const id = newId();
  const ts = now();
  db.prepare(`INSERT INTO ce_goals (id, chat_id, branch_id, character_id, title, description, kind, horizon, priority, completion_criteria,
    anchor_message_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, scope.chatId, scope.branchId, scope.characterId, input.title, input.description, input.kind, input.horizon, input.priority,
    input.completionCriteria, input.anchorMessageId, input.position, ts, ts
  );
  return id;
}

export function listGoals(scope: Scope, uptoPosition = Number.MAX_SAFE_INTEGER): CeGoal[] {
  const rows = db.prepare(`SELECT g.* FROM ce_goals g LEFT JOIN messages m ON m.id = g.anchor_message_id
    WHERE g.chat_id = ? AND g.branch_id = ? AND g.character_id = ? AND ${VISIBLE_SQL("g")} AND COALESCE(m.sort_order, g.position) <= ? ORDER BY g.position ASC, g.created_at ASC`)
    .all(scope.chatId, scope.branchId, scope.characterId, uptoPosition) as GoalRow[];
  const events = listVisibleEvents(scope, { kinds: ["goal"], uptoPosition });
  const byTarget = new Map<string, CeEvent[]>();
  for (const event of events) byTarget.set(event.target, [...(byTarget.get(event.target) || []), event]);
  return rows.map((row) => {
    let priority = row.priority;
    let progress = 0;
    let status = row.status as CeGoalStatus;
    const history: CeGoal["history"] = [];
    for (const event of byTarget.get(row.id) || []) {
      priority = Math.max(0, Math.min(1, priority + (Number(event.payload.priorityDelta) || 0)));
      progress = Math.max(0, Math.min(1, progress + (Number(event.payload.progressDelta) || 0)));
      const nextStatus = typeof event.payload.status === "string" ? event.payload.status as CeGoalStatus : undefined;
      if (nextStatus) status = nextStatus;
      if (status === "completed") progress = 1;
      history.push({ eventId: event.id, note: event.reason, status: nextStatus, at: event.createdAt });
    }
    return {
      id: row.id, characterId: row.character_id, title: row.title, description: row.description, kind: row.kind as CeGoalKind,
      horizon: row.horizon as CeGoalHorizon, priority, progress, status, completionCriteria: row.completion_criteria,
      anchorMessageId: row.anchor_message_id, createdAt: row.created_at, history
    };
  });
}

export function updateGoalRow(id: string, patch: { title?: string; description?: string; kind?: CeGoalKind; horizon?: CeGoalHorizon; priority?: number; status?: CeGoalStatus; completionCriteria?: string }): boolean {
  const row = db.prepare("SELECT * FROM ce_goals WHERE id = ?").get(id) as GoalRow | undefined;
  if (!row) return false;
  db.prepare("UPDATE ce_goals SET title = ?, description = ?, kind = ?, horizon = ?, priority = ?, status = ?, completion_criteria = ?, updated_at = ? WHERE id = ?").run(
    patch.title ?? row.title, patch.description ?? row.description, patch.kind ?? row.kind, patch.horizon ?? row.horizon,
    patch.priority ?? row.priority, patch.status ?? row.status, patch.completionCriteria ?? row.completion_criteria, now(), id
  );
  // A manual status/priority overrides earlier automatic updates.
  if (patch.status !== undefined || patch.priority !== undefined) {
    db.prepare("UPDATE ce_events SET reverted = 1 WHERE kind = 'goal' AND target = ?").run(id);
  }
  return true;
}

export function getGoalScope(id: string): (Scope & { id: string }) | null {
  const row = db.prepare("SELECT id, chat_id, branch_id, character_id FROM ce_goals WHERE id = ?").get(id) as { id: string; chat_id: string; branch_id: string; character_id: string } | undefined;
  return row ? { id: row.id, chatId: row.chat_id, branchId: row.branch_id, characterId: row.character_id } : null;
}

export function deleteGoal(id: string): boolean {
  return db.transaction(() => {
    db.prepare("DELETE FROM ce_events WHERE kind = 'goal' AND target = ?").run(id);
    return db.prepare("DELETE FROM ce_goals WHERE id = ?").run(id).changes > 0;
  })();
}

// ---------------------------------------------------------------- snapshots

export function getSnapshot(scope: Scope): { position: number; fingerprint: string; state: unknown; version: number } | null {
  const row = db.prepare("SELECT position, fingerprint, state_json, version FROM ce_snapshots WHERE chat_id = ? AND branch_id = ? AND character_id = ?")
    .get(scope.chatId, scope.branchId, scope.characterId) as { position: number; fingerprint: string; state_json: string; version: number } | undefined;
  if (!row) return null;
  try {
    return { position: row.position, fingerprint: row.fingerprint, state: JSON.parse(row.state_json), version: row.version };
  } catch {
    return null;
  }
}

export function putSnapshot(scope: Scope, position: number, fingerprint: string, state: unknown, version: number) {
  db.prepare(`INSERT INTO ce_snapshots (chat_id, branch_id, character_id, position, fingerprint, state_json, version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id, branch_id, character_id) DO UPDATE SET position = excluded.position, fingerprint = excluded.fingerprint,
    state_json = excluded.state_json, version = excluded.version, created_at = excluded.created_at`)
    .run(scope.chatId, scope.branchId, scope.characterId, position, fingerprint, JSON.stringify(state), version, now());
}

export function deleteSnapshots(chatId: string, branchId?: string) {
  if (branchId) db.prepare("DELETE FROM ce_snapshots WHERE chat_id = ? AND branch_id = ?").run(chatId, branchId);
  else db.prepare("DELETE FROM ce_snapshots WHERE chat_id = ?").run(chatId);
}

// ---------------------------------------------------------------- analysis log

export interface TimelineRow { id: string; role: string; content: string; character_name: string | null; sort_order: number; created_at: string; ce_participants?: string | null }

/** A user turn is confirmed only when it has a visible, accepted reply. */
const ACCEPTED_SQL = `m.deleted = 0 AND m.ce_eligible = 1 AND (m.role = 'assistant' OR (m.role = 'user' AND EXISTS (
  SELECT 1 FROM messages a WHERE a.chat_id = m.chat_id AND a.branch_id = m.branch_id AND a.deleted = 0 AND a.ce_eligible = 1 AND a.role = 'assistant'
    AND a.sort_order > m.sort_order AND NOT EXISTS (SELECT 1 FROM messages u WHERE u.chat_id = m.chat_id AND u.branch_id = m.branch_id
      AND u.deleted = 0 AND u.role = 'user' AND u.sort_order > m.sort_order AND u.sort_order < a.sort_order))))`;

export function branchMessages(chatId: string, branchId: string, limit?: number): TimelineRow[] {
  const select = `SELECT m.id, m.role, m.content, m.character_name, m.sort_order, m.created_at, m.ce_participants FROM messages m
    WHERE m.chat_id = ? AND m.branch_id = ? AND ${ACCEPTED_SQL}`;
  return (limit === undefined
    ? db.prepare(`${select} ORDER BY m.sort_order, m.created_at, m.id`).all(chatId, branchId)
    : db.prepare(`SELECT * FROM (${select} ORDER BY m.sort_order DESC, m.created_at DESC, m.id DESC LIMIT ?) ORDER BY sort_order, created_at, id`)
      .all(chatId, branchId, limit)) as TimelineRow[];
}

export function acceptedTail(scope: Pick<Scope, "chatId" | "branchId">): { position: number; createdAt: string | null } {
  const row = db.prepare(`SELECT sort_order, created_at FROM messages WHERE chat_id = ? AND branch_id = ?
    AND deleted = 0 AND ce_eligible = 1 AND role = 'assistant' ORDER BY sort_order DESC, created_at DESC, id DESC LIMIT 1`)
    .get(scope.chatId, scope.branchId) as { sort_order: number; created_at: string } | undefined;
  return { position: row?.sort_order ?? 0, createdAt: row?.created_at ?? null };
}

export function analysisStatus(messageIds: string[]): Map<string, { status: string; attempts: number; reflected: boolean }> {
  const out = new Map<string, { status: string; attempts: number; reflected: boolean }>();
  for (let i = 0; i < messageIds.length; i += 400) {
    const slice = messageIds.slice(i, i + 400);
    const rows = db.prepare(`SELECT message_id, status, attempts, reflected FROM ce_analysis_log WHERE message_id IN (${slice.map(() => "?").join(",")})`)
      .all(...slice) as Array<{ message_id: string; status: string; attempts: number; reflected: number }>;
    for (const row of rows) out.set(row.message_id, { status: row.status, attempts: row.attempts, reflected: row.reflected === 1 });
  }
  return out;
}

export function markAnalyzed(chatId: string, branchId: string, messageIds: string[], status: "done" | "failed" | "skipped" | "stale" | "baseline") {
  const stmt = db.prepare(`INSERT INTO ce_analysis_log (message_id, chat_id, branch_id, status, attempts, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET status = excluded.status, attempts = ce_analysis_log.attempts + (CASE WHEN excluded.status = 'failed' THEN 1 ELSE 0 END), updated_at = excluded.updated_at`);
  const ts = now();
  for (const id of messageIds) stmt.run(id, chatId, branchId, status, status === "failed" ? 1 : 0, ts);
}

/** Re-enabling never silently analyzes turns written while the engine was off. */
export function baselineUnanalyzedHistory(chatId?: string, branchId?: string): number {
  const where = ["m.deleted = 0", "m.role IN ('user', 'assistant')"];
  const args: string[] = [];
  if (chatId) { where.push("m.chat_id = ?"); args.push(chatId); }
  if (branchId) { where.push("m.branch_id = ?"); args.push(branchId); }
  return db.prepare(`INSERT INTO ce_analysis_log (message_id, chat_id, branch_id, status, attempts, reflected, updated_at)
    SELECT m.id, m.chat_id, m.branch_id, 'baseline', 0, 0, ? FROM messages m WHERE ${where.join(" AND ")}
    ON CONFLICT(message_id) DO UPDATE SET status = 'baseline', reflected = 0
      WHERE ce_analysis_log.status != 'done'`).run(now(), ...args).changes;
}

export function markReflected(messageIds: string[]) {
  const stmt = db.prepare("UPDATE ce_analysis_log SET reflected = 1 WHERE message_id = ?");
  for (const id of messageIds) stmt.run(id);
}

// ---------------------------------------------------------------- runs and retrievals

export function startRun(chatId: string, branchId: string, kind: CeRunSummary["kind"], detail = ""): string {
  const id = newId();
  db.prepare("INSERT INTO ce_runs (id, chat_id, branch_id, kind, status, detail, started_at) VALUES (?, ?, ?, ?, 'running', ?, ?)")
    .run(id, chatId, branchId, kind, detail.slice(0, 400), now());
  return id;
}

export function finishRun(id: string, status: CeRunSummary["status"], detail: string, stages: Record<string, number>, durationMs: number) {
  db.prepare("UPDATE ce_runs SET status = ?, detail = ?, stages_json = ?, duration_ms = ? WHERE id = ?")
    .run(status, detail.slice(0, 600), JSON.stringify(stages), Math.round(durationMs), id);
  const row = db.prepare("SELECT chat_id FROM ce_runs WHERE id = ?").get(id) as { chat_id: string } | undefined;
  if (row) {
    db.prepare("DELETE FROM ce_runs WHERE chat_id = ? AND id NOT IN (SELECT id FROM ce_runs WHERE chat_id = ? ORDER BY started_at DESC LIMIT 200)").run(row.chat_id, row.chat_id);
  }
}

export function listRuns(chatId: string, branchId?: string, limit = 30): CeRunSummary[] {
  const rows = (branchId
    ? db.prepare("SELECT * FROM ce_runs WHERE chat_id = ? AND branch_id = ? ORDER BY started_at DESC LIMIT ?").all(chatId, branchId, limit)
    : db.prepare("SELECT * FROM ce_runs WHERE chat_id = ? ORDER BY started_at DESC LIMIT ?").all(chatId, limit)) as Array<{
    id: string; chat_id: string; branch_id: string; kind: string; status: string; detail: string; stages_json: string; started_at: string; duration_ms: number | null;
  }>;
  return rows.map((row) => ({
    id: row.id, chatId: row.chat_id, branchId: row.branch_id, kind: row.kind as CeRunSummary["kind"], status: row.status as CeRunSummary["status"],
    detail: row.detail, stages: parseObject(row.stages_json) as Record<string, number>, startedAt: row.started_at, durationMs: row.duration_ms
  }));
}

export function saveRetrieval(messageId: string, chatId: string, branchId: string, traces: CeRetrievalTrace[]) {
  db.prepare("INSERT OR REPLACE INTO ce_retrievals (message_id, chat_id, branch_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(messageId, chatId, branchId, JSON.stringify(traces.map((trace) => ({ ...trace, messageId }))), now());
}

export function listRetrievals(chatId: string, branchId: string, limit = 20): CeRetrievalTrace[] {
  const rows = db.prepare(`SELECT r.payload_json FROM ce_retrievals r JOIN messages m ON m.id = r.message_id AND m.deleted = 0
    WHERE r.chat_id = ? AND r.branch_id = ? ORDER BY r.created_at DESC LIMIT ?`).all(chatId, branchId, limit) as Array<{ payload_json: string }>;
  return rows.flatMap((row) => {
    try {
      const parsed = JSON.parse(row.payload_json);
      return Array.isArray(parsed) ? parsed as CeRetrievalTrace[] : [];
    } catch {
      return [];
    }
  });
}

// ---------------------------------------------------------------- lifecycle hooks

const ENGINE_TABLES = ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_snapshots", "ce_analysis_log", "ce_runs", "ce_retrievals"];

export function hasEngineRows(chatId: string, branchId?: string): boolean {
  for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_analysis_log"]) {
    const row = branchId
      ? db.prepare(`SELECT 1 FROM ${table} WHERE chat_id = ? AND branch_id = ? LIMIT 1`).get(chatId, branchId)
      : db.prepare(`SELECT 1 FROM ${table} WHERE chat_id = ? LIMIT 1`).get(chatId);
    if (row) return true;
  }
  return false;
}

export function deleteEngineRowsForChat(chatId: string) {
  invalidateEngineWork({ chatId });
  const memoryIds = (db.prepare("SELECT id FROM ce_memories WHERE chat_id = ?").all(chatId) as Array<{ id: string }>).map((row) => row.id);
  for (const table of ENGINE_TABLES) db.prepare(`DELETE FROM ${table} WHERE chat_id = ?`).run(chatId);
  db.prepare("DELETE FROM ce_sessions WHERE chat_id = ?").run(chatId);
  deleteMemoryFts(memoryIds);
}

export function deleteEngineRowsForBranch(chatId: string, branchId: string) {
  invalidateEngineWork({ chatId, branchId });
  const memoryIds = (db.prepare("SELECT id FROM ce_memories WHERE chat_id = ? AND branch_id = ?").all(chatId, branchId) as Array<{ id: string }>).map((row) => row.id);
  for (const table of ENGINE_TABLES) db.prepare(`DELETE FROM ${table} WHERE chat_id = ? AND branch_id = ?`).run(chatId, branchId);
  deleteMemoryFts(memoryIds);
}

export function deleteEngineRowsForCharacter(characterId: string) {
  invalidateEngineWork({ characterId });
  const memoryIds = (db.prepare("SELECT id FROM ce_memories WHERE character_id = ?").all(characterId) as Array<{ id: string }>).map((row) => row.id);
  for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_snapshots"]) {
    db.prepare(`DELETE FROM ${table} WHERE character_id = ?`).run(characterId);
  }
  db.prepare("DELETE FROM ce_profiles WHERE character_id = ?").run(characterId);
  deleteMemoryFts(memoryIds);
}

/**
 * Copy the engine state that existed at a fork point into a new branch,
 * remapping message anchors. Called inside the fork transaction, so a branch
 * inherits exactly what its copied history produced and nothing after it.
 */
export function copyEngineStateForFork(chatId: string, fromBranchId: string, toBranchId: string, idMap: Map<string, string>, forkPosition: number, sourcePositions: number[] = []) {
  if (!hasEngineRows(chatId, fromBranchId)) return;
  // Forked messages are renumbered 1..n; map old sort orders onto the new ones.
  const sorted = [...sourcePositions].sort((a, b) => a - b);
  const mapPosition = (position: number) => {
    if (!sorted.length) return position;
    let count = 0;
    while (count < sorted.length && sorted[count] <= position) count += 1;
    return count;
  };
  const inherit = (anchor: string | null, position: number) => anchor ? idMap.has(anchor) : position <= forkPosition;
  const mapAnchor = (anchor: string | null) => anchor ? idMap.get(anchor) ?? null : null;
  const mapMessages = (raw: string) => JSON.stringify(parseList(raw).flatMap((id) => idMap.has(id) ? [idMap.get(id)!] : []));

  const memoryMap = new Map<string, string>();
  const memories = db.prepare("SELECT * FROM ce_memories WHERE chat_id = ? AND branch_id = ?").all(chatId, fromBranchId) as MemoryRow[];
  const insertMemoryStmt = db.prepare(`INSERT INTO ce_memories (id, chat_id, branch_id, character_id, type, content, content_hash, importance, emotional_impact,
    confidence, entities_json, tags_json, source_message_ids_json, source_memory_ids_json, contradicts_json, anchor_message_id, position, scene_label, origin, status, pinned,
    resolved, consolidated_into, recall_count, last_recalled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const kept = memories.filter((row) => inherit(row.anchor_message_id, row.position)
    && parseList(row.source_message_ids_json).every((id) => idMap.has(id)));
  for (const row of kept) memoryMap.set(row.id, newId());
  for (const row of kept) {
    const id = memoryMap.get(row.id)!;
    const mapMemories = (raw: string) => JSON.stringify(parseList(raw).flatMap((sid) => memoryMap.has(sid) ? [memoryMap.get(sid)!] : []));
    insertMemoryStmt.run(id, chatId, toBranchId, row.character_id, row.type, row.content, row.content_hash, row.importance, row.emotional_impact,
      row.confidence, row.entities_json, row.tags_json, mapMessages(row.source_message_ids_json), mapMemories(row.source_memory_ids_json),
      mapMemories(row.contradicts_json || "[]"), mapAnchor(row.anchor_message_id),
      mapPosition(row.position), row.scene_label, row.origin,
      row.status === "consolidated" && row.consolidated_into && !memoryMap.has(row.consolidated_into) ? "active" : row.status, row.pinned, row.resolved,
      row.consolidated_into ? memoryMap.get(row.consolidated_into) ?? null : null, row.recall_count, row.last_recalled_at, row.created_at, row.updated_at);
    upsertMemoryFts(id, row.content);
  }

  const beliefMap = new Map<string, string>();
  const beliefs = db.prepare("SELECT * FROM ce_beliefs WHERE chat_id = ? AND branch_id = ?").all(chatId, fromBranchId) as BeliefRow[];
  const insertBeliefStmt = db.prepare(`INSERT INTO ce_beliefs (id, chat_id, branch_id, character_id, subject, statement, kind, confidence, source, entities_json,
    truth, status, anchor_message_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const row of beliefs) {
    if (!inherit(row.anchor_message_id, row.position)) continue;
    const id = newId();
    beliefMap.set(row.id, id);
    insertBeliefStmt.run(id, chatId, toBranchId, row.character_id, row.subject, row.statement, row.kind, row.confidence, row.source, row.entities_json,
      row.truth, row.status, mapAnchor(row.anchor_message_id), mapPosition(row.position), row.created_at, row.updated_at);
  }

  const goalMap = new Map<string, string>();
  const goals = db.prepare("SELECT * FROM ce_goals WHERE chat_id = ? AND branch_id = ?").all(chatId, fromBranchId) as GoalRow[];
  const insertGoalStmt = db.prepare(`INSERT INTO ce_goals (id, chat_id, branch_id, character_id, title, description, kind, horizon, priority, status,
    completion_criteria, anchor_message_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const row of goals) {
    if (!inherit(row.anchor_message_id, row.position)) continue;
    const id = newId();
    goalMap.set(row.id, id);
    insertGoalStmt.run(id, chatId, toBranchId, row.character_id, row.title, row.description, row.kind, row.horizon, row.priority, row.status,
      row.completion_criteria, mapAnchor(row.anchor_message_id), mapPosition(row.position), row.created_at, row.updated_at);
  }

  const events = db.prepare("SELECT * FROM ce_events WHERE chat_id = ? AND branch_id = ? ORDER BY seq ASC").all(chatId, fromBranchId) as EventRow[];
  const insertEventStmt = db.prepare(`INSERT OR IGNORE INTO ce_events (id, chat_id, branch_id, character_id, kind, target, payload_json, reason, importance,
    anchor_message_id, position, idempotency_key, reverted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const row of events) {
    if (!inherit(row.anchor_message_id, row.position)) continue;
    let target = row.target;
    if (row.kind === "belief") { if (!beliefMap.has(target)) continue; target = beliefMap.get(target)!; }
    if (row.kind === "goal") { if (!goalMap.has(target)) continue; target = goalMap.get(target)!; }
    insertEventStmt.run(newId(), chatId, toBranchId, row.character_id, row.kind, target, row.payload_json, row.reason, row.importance,
      mapAnchor(row.anchor_message_id), mapPosition(row.position), `${row.idempotency_key}@${toBranchId}`, row.reverted, row.created_at);
  }

  const logRows = db.prepare("SELECT * FROM ce_analysis_log WHERE chat_id = ? AND branch_id = ?").all(chatId, fromBranchId) as Array<{
    message_id: string; status: string; attempts: number; content_hash: string; reflected: number; updated_at: string;
  }>;
  const insertLog = db.prepare("INSERT OR IGNORE INTO ce_analysis_log (message_id, chat_id, branch_id, status, attempts, content_hash, reflected, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const row of logRows) {
    const mapped = idMap.get(row.message_id);
    if (mapped) insertLog.run(mapped, chatId, toBranchId, row.status, row.attempts, row.content_hash, row.reflected, row.updated_at);
  }
}

/**
 * An old turn changes all subsequent derived interpretations, not just its own
 * anchor. Drop the automatic suffix atomically; preserve explicit manual state.
 */
export function invalidateDerivedFromMessages(chatId: string, branchId: string, messageIds: string[]) {
  invalidateEngineWork({ chatId, branchId });
  if (!messageIds.length || !hasEngineRows(chatId, branchId)) return;
  const changed = new Set(messageIds);
  const rows = db.prepare("SELECT id, sort_order FROM messages WHERE chat_id = ? AND branch_id = ?").all(chatId, branchId) as Array<{ id: string; sort_order: number }>;
  const positions = rows.filter((row) => changed.has(row.id)).map((row) => row.sort_order);
  const from = positions.length ? Math.min(...positions) : 0;
  const affected = rows.filter((row) => row.sort_order >= from).map((row) => row.id);
  const affectedSet = new Set(affected);
  db.transaction(() => {
    for (const table of ["ce_events", "ce_beliefs", "ce_goals"]) {
      db.prepare(`DELETE FROM ${table} WHERE chat_id = ? AND branch_id = ? AND anchor_message_id IS NOT NULL AND position >= ?`).run(chatId, branchId, from);
    }
    db.prepare(`DELETE FROM ce_events WHERE chat_id = ? AND branch_id = ? AND
      ((kind = 'belief' AND target NOT IN (SELECT id FROM ce_beliefs)) OR (kind = 'goal' AND target NOT IN (SELECT id FROM ce_goals)))`).run(chatId, branchId);
    const memories = db.prepare("SELECT id, position, anchor_message_id, source_message_ids_json, source_memory_ids_json, origin FROM ce_memories WHERE chat_id = ? AND branch_id = ?")
      .all(chatId, branchId) as Array<{ id: string; position: number; anchor_message_id: string | null; source_message_ids_json: string; source_memory_ids_json: string; origin: string }>;
    const removed = new Set(memories.filter((row) => row.origin !== "manual" && (
      (row.anchor_message_id !== null && row.position >= from) || parseList(row.source_message_ids_json).some((id) => affectedSet.has(id))
    )).map((row) => row.id));
    let grew = true;
    while (grew) {
      grew = false;
      for (const row of memories) {
        if (row.origin !== "manual" && !removed.has(row.id) && parseList(row.source_memory_ids_json).some((id) => removed.has(id))) {
          removed.add(row.id);
          grew = true;
        }
      }
    }
    const remove = db.prepare("DELETE FROM ce_memories WHERE id = ?");
    const restore = db.prepare("UPDATE ce_memories SET status = 'active', consolidated_into = NULL WHERE consolidated_into = ?");
    for (const id of removed) { restore.run(id); remove.run(id); }
    deleteMemoryFts([...removed]);
    markAnalyzed(chatId, branchId, affected, "stale");
    const resetReflected = db.prepare("UPDATE ce_analysis_log SET reflected = 0 WHERE message_id = ?");
    const removeTrace = db.prepare("DELETE FROM ce_retrievals WHERE message_id = ?");
    for (const id of affected) { resetReflected.run(id); removeTrace.run(id); }
    deleteSnapshots(chatId, branchId);
  })();
}
