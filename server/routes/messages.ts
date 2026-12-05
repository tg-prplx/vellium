import { Router } from "express";
import { db, roughTokenCount } from "../db.js";
import { getSettings, getTimeline, type MessageRow } from "../modules/chat/routeHelpers.js";
import { onMessageDeleted, onMessageEdited } from "../modules/characterEngine/pipeline.js";

const router = Router();

const normalizeSortOrder = db.transaction((chatId: string, branchId: string) => {
  const rows = db.prepare(
    "SELECT id FROM messages WHERE chat_id = ? AND branch_id = ? AND deleted = 0 ORDER BY sort_order ASC, created_at ASC, id ASC"
  ).all(chatId, branchId) as { id: string }[];

  // Keep unanchored manual state at the same narrative point after renumbering.
  for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals"]) {
    db.prepare(`UPDATE ${table} SET position = (SELECT COUNT(*) FROM messages m WHERE m.chat_id = ? AND m.branch_id = ?
      AND m.deleted = 0 AND m.sort_order <= ${table}.position) WHERE chat_id = ? AND branch_id = ? AND anchor_message_id IS NULL`)
      .run(chatId, branchId, chatId, branchId);
  }
  const update = db.prepare("UPDATE messages SET sort_order = ? WHERE id = ?");
  rows.forEach((row, index) => {
    update.run(index + 1, row.id);
  });
});

router.patch("/:id", (req, res) => {
  const content = String(req.body?.content ?? "");
  const row = db.prepare("SELECT * FROM messages WHERE id = ? AND deleted = 0")
    .get(req.params.id) as MessageRow | undefined;

  if (!row) {
    res.status(404).json({ error: "Message not found" });
    return;
  }

  db.prepare(
    "UPDATE messages SET content = ?, ce_eligible = CASE WHEN trim(?) != '' THEN 1 ELSE 0 END, token_count = ?, token_count_source = 'estimate', generation_stats = NULL, generation_started_at = NULL, generation_completed_at = NULL, generation_duration_ms = NULL WHERE id = ? AND chat_id = ? AND branch_id = ? AND deleted = 0"
  ).run(content, content, roughTokenCount(content), row.id, row.chat_id, row.branch_id);
  // Character state derived from the old wording is no longer true for this branch.
  if (content !== row.content || row.ce_eligible === 0) onMessageEdited(row.chat_id, row.branch_id, row.id, getSettings() as Record<string, unknown>);

  res.json({ ok: true, timeline: getTimeline(row.chat_id, row.branch_id) });
});

router.delete("/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM messages WHERE id = ? AND deleted = 0")
    .get(req.params.id) as MessageRow | undefined;

  if (!row) {
    res.status(404).json({ error: "Message not found" });
    return;
  }

  const deleteMessage = db.transaction(() => {
    onMessageDeleted(row.chat_id, row.branch_id, row.id);
    // UI delete should be precise: remove only the selected message.
    db.prepare(
      "UPDATE messages SET deleted = 1 WHERE id = ? AND chat_id = ? AND branch_id = ? AND deleted = 0"
    ).run(row.id, row.chat_id, row.branch_id);
    // Also remove tool/reasoning records directly attached to this message.
    db.prepare(
      "UPDATE messages SET deleted = 1 WHERE parent_id = ? AND chat_id = ? AND branch_id = ? AND role = 'tool' AND deleted = 0"
    ).run(row.id, row.chat_id, row.branch_id);
    normalizeSortOrder(row.chat_id, row.branch_id);
  });
  deleteMessage();

  res.json({ ok: true, timeline: getTimeline(row.chat_id, row.branch_id) });
});

export default router;
