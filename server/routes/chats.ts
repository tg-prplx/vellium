import { Router } from "express";
import { db, newId, now } from "../db.js";
import {
  normalizeCharacterIdList,
  normalizeLorebookIdList,
  resolveLorebookIds
} from "../modules/chat/attachments.js";
import {
  getSettings,
  getTimeline,
  parseCardData,
  pickInitialGreeting,
  pickStringList,
  resolveBranch
} from "../modules/chat/routeHelpers.js";
import { desktopPetReply } from "../modules/chat/desktopPetHandlers.js";
import {
  abortChatGeneration,
  nextCharacterTurn,
  regenerateChatReply,
  sendChatMessage
} from "../modules/chat/generationHandlers.js";
import {
  compressChat,
  translateMessage,
  ttsMessage,
  ttsMessageRealtime,
  ttsTextRealtime,
  ttsText
} from "../modules/chat/contentHandlers.js";
import {
  deleteBranch,
  deleteChatCascade,
  forkBranch,
  insertChatRecord,
  listBranches,
  renameBranch
} from "../modules/chat/repository.js";
import { selectReplyVariant } from "../modules/chat/replyVariants.js";
import {
  getChatPreset,
  getChatSampler,
  updateChatPreset,
  updateChatSampler
} from "../modules/chat/settingsHandlers.js";
import { getChatRagBinding, setChatRagBinding } from "../services/rag.js";
import { exportChatJson } from "../modules/chat/exportChat.js";
import { readCharacterSceneDefaults } from "../modules/chat/characterSceneDefaults.js";

import { getChatContextBudget, previewChatContext, updateChatContext } from "../modules/chat/contextHandlers.js";
import { suggestReplies } from "../modules/chat/replySuggestions.js";
import { initSessionForNewChat } from "../modules/characterEngine/config.js";
import { scheduleAnalysis } from "../modules/characterEngine/pipeline.js";

const router = Router();
router.post("/:id/context/preview", previewChatContext);
router.get("/:id/context/budget", getChatContextBudget);
router.post("/:id/reply-suggestions", suggestReplies);
router.patch("/:id/context", updateChatContext);

// --- Routes ---

// Abort/interrupt stream
router.post("/:id/abort", abortChatGeneration);

router.post("/", (req, res) => {
  const { title, characterId, characterIds } = req.body;
  const settings = getSettings();
  const chatId = newId();
  const ts = now();

  const allCharIds: string[] = characterIds?.length ? characterIds : (characterId ? [characterId] : []);
  const primaryCharacterId = allCharIds[0] || null;
  const firstChar = primaryCharacterId
    ? db.prepare("SELECT name, greeting, card_json, lorebook_id FROM characters WHERE id = ?").get(primaryCharacterId) as {
      name: string;
      greeting: string;
      card_json: string;
      lorebook_id: string | null;
    } | undefined
    : undefined;
  let lorebookIds = normalizeLorebookIdList(req.body?.lorebookIds);
  if (lorebookIds.length === 0 && req.body?.lorebookId) {
    lorebookIds = [String(req.body.lorebookId).trim()].filter(Boolean);
  }
  if (lorebookIds.length === 0 && firstChar?.lorebook_id) {
    lorebookIds = [firstChar.lorebook_id];
  }
  const sceneDefaults = readCharacterSceneDefaults(firstChar?.card_json, chatId);
  // If the character has a greeting, it becomes the first message.
  let firstMessage: { content: string; characterName: string } | null = null;
  if (firstChar) {
    const cardData = parseCardData(firstChar.card_json);
    const alternateGreetings = pickStringList(cardData.alternate_greetings);
    const firstGreeting = String(firstChar.greeting || "").trim();
    const greetingToInsert = pickInitialGreeting(firstGreeting, alternateGreetings, settings.useAlternateGreetings === true);
    if (greetingToInsert) firstMessage = { content: greetingToInsert, characterName: firstChar.name };
  }
  const { lorebookId } = insertChatRecord({ id: chatId, title, primaryCharacterId, characterIds: allCharIds, lorebookIds, sceneDefaults, firstMessage, createdAt: ts });
  initSessionForNewChat(chatId, settings as Record<string, unknown>);

  res.json({ id: chatId, title, characterId: primaryCharacterId, characterIds: allCharIds, lorebookId, lorebookIds, createdAt: ts });
});

router.get("/", (_req, res) => {
  const rows = db.prepare("SELECT * FROM chats ORDER BY created_at DESC").all() as {
    id: string; title: string; character_id: string | null; character_ids: string | null; lorebook_id: string | null; lorebook_ids: string | null; auto_conversation: number; created_at: string;
  }[];
  res.json(rows.map((r) => {
    let characterIds: string[] = [];
    try { characterIds = JSON.parse(r.character_ids || "[]"); } catch { /* empty */ }
    const lorebookIds = resolveLorebookIds(r);
    return {
      id: r.id, title: r.title, characterId: r.character_id,
      characterIds,
      lorebookId: lorebookIds[0] || r.lorebook_id || null,
      lorebookIds,
      autoConversation: r.auto_conversation === 1,
      createdAt: r.created_at
    };
  }));
});

router.post("/desktop-pet/reply", desktopPetReply);

// Rename chat
router.patch("/:id", (req, res) => {
  const chatId = req.params.id;
  const title = String(req.body?.title || "").trim();
  if (!title) {
    res.status(400).json({ error: "title is required" });
    return;
  }
  const existing = db.prepare("SELECT id FROM chats WHERE id = ?").get(chatId) as { id: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: "Chat not found" });
    return;
  }
  db.prepare("UPDATE chats SET title = ? WHERE id = ?").run(title.slice(0, 160), chatId);
  res.json({ ok: true, title: title.slice(0, 160) });
});

// Delete chat
router.delete("/:id", (req, res) => {
  deleteChatCascade(req.params.id);
  res.json({ ok: true });
});

// Update chat character list
router.patch("/:id/characters", (req, res) => {
  const chatId = req.params.id;
  const ids = normalizeCharacterIdList(req.body?.characterIds);
  const primaryCharacterId = ids[0] || null;
  db.prepare("UPDATE chats SET character_ids = ?, character_id = ? WHERE id = ?")
    .run(JSON.stringify(ids), primaryCharacterId, chatId);
  res.json({ ok: true, characterIds: ids, characterId: primaryCharacterId });
});

router.patch("/:id/lorebook", (req, res) => {
  const chatId = req.params.id;
  let lorebookIds = normalizeLorebookIdList(req.body?.lorebookIds);
  if (lorebookIds.length === 0 && req.body?.lorebookId) {
    lorebookIds = [String(req.body.lorebookId).trim()].filter(Boolean);
  }
  const lorebookId = lorebookIds[0] || null;
  db.prepare("UPDATE chats SET lorebook_id = ?, lorebook_ids = ? WHERE id = ?").run(lorebookId, JSON.stringify(lorebookIds), chatId);
  res.json({ ok: true, lorebookId, lorebookIds });
});

router.get("/:id/lorebook", (req, res) => {
  const chatId = req.params.id;
  const row = db.prepare("SELECT lorebook_id, lorebook_ids FROM chats WHERE id = ?").get(chatId) as { lorebook_id: string | null; lorebook_ids: string | null } | undefined;
  const lorebookIds = resolveLorebookIds(row);
  res.json({ lorebookId: lorebookIds[0] || row?.lorebook_id || null, lorebookIds });
});

router.get("/:id/rag", (req, res) => {
  const chatId = req.params.id;
  const settings = getSettings();
  const binding = getChatRagBinding(chatId, settings as Record<string, unknown>);
  res.json(binding);
});

router.patch("/:id/rag", (req, res) => {
  const chatId = req.params.id;
  const enabled = req.body?.enabled === true;
  const collectionIds = req.body?.collectionIds;
  const binding = setChatRagBinding(chatId, enabled, collectionIds);
  res.json(binding);
});

router.get("/:id/branches", (req, res) => {
  res.json(listBranches(req.params.id));
});

router.patch("/:id/branches/:branchId", (req, res) => {
  const name = String(req.body?.name || "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 80) {
    res.status(400).json({ error: "Branch name must contain 1 to 80 characters" });
    return;
  }
  const branch = renameBranch(req.params.id, req.params.branchId, name);
  if (!branch) {
    res.status(404).json({ error: "Branch not found" });
    return;
  }
  res.json(branch);
});

router.delete("/:id/branches/:branchId", (req, res) => {
  const result = deleteBranch(req.params.id, req.params.branchId);
  if (!result.ok) {
    res.status(result.reason === "last_branch" ? 409 : 404).json({
      error: result.reason === "last_branch" ? "The last branch cannot be deleted" : "Branch not found"
    });
    return;
  }
  res.json(result);
});

router.get("/:id/export/json", (req, res) => {
  const payload = exportChatJson(req.params.id, String(req.query.branchId || "").trim() || undefined);
  if (!payload) {
    res.status(404).json({ error: "Chat not found" });
    return;
  }
  const filenameBase = String(payload.chat.title || "chat")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "chat";
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filenameBase}.vellium-chat.json"`);
  res.send(`${JSON.stringify(payload, null, 2)}\n`);
});

router.get("/:id/timeline", (req, res) => {
  const branchId = resolveBranch(req.params.id, req.query.branchId as string | undefined);
  res.json(getTimeline(req.params.id, branchId));
});

router.post("/:id/send", sendChatMessage);

router.post("/:id/fork", (req, res) => {
  const chatId = req.params.id;
  const { parentMessageId, name } = req.body;
  if (!parentMessageId) {
    res.status(400).json({ error: "parentMessageId is required" });
    return;
  }

  const branch = forkBranch(chatId, String(parentMessageId), name);
  if (!branch) {
    res.status(404).json({ error: "Parent message not found" });
    return;
  }
  res.json(branch);
});

router.post("/:id/regenerate", regenerateChatReply);

// Switch the tail reply to the previous or next regenerated variant.
router.post("/:id/variants", (req, res) => {
  const chatId = req.params.id;
  const branchId = resolveBranch(chatId, typeof req.body?.branchId === "string" ? req.body.branchId : undefined);
  const messageId = typeof req.body?.messageId === "string" ? req.body.messageId : "";
  const direction = req.body?.direction === -1 || req.body?.direction === 1 ? req.body.direction as -1 | 1 : null;
  if (!messageId || !direction) {
    res.status(400).json({ error: "messageId and direction (-1 or 1) are required" });
    return;
  }
  const result = selectReplyVariant(chatId, branchId, messageId, direction);
  if (result === "not_tail") {
    res.status(409).json({ error: "Only the latest reply can switch variants" });
    return;
  }
  if (result === "out_of_range") {
    res.status(400).json({ error: "No variant in that direction" });
    return;
  }
  void scheduleAnalysis(chatId, branchId, { force: true });
  res.json(getTimeline(chatId, branchId));
});

// Another reply without a new user message: a chosen character's turn, or "Continue".
router.post("/:id/next-turn", nextCharacterTurn);

router.post("/:id/compress", compressChat);

// --- Translate message ---
router.post("/messages/:id/translate", translateMessage);

// --- TTS message (OpenAI-compatible audio/speech) ---
router.post("/messages/:id/tts", ttsMessage);
router.post("/messages/:id/tts/realtime", ttsMessageRealtime);
router.post("/tts", ttsText);
router.post("/tts/realtime", ttsTextRealtime);

// --- Per-chat sampler config ---
router.patch("/:id/sampler", updateChatSampler);

router.get("/:id/sampler", getChatSampler);

// --- Per-chat active preset ---
router.patch("/:id/preset", updateChatPreset);

router.get("/:id/preset", getChatPreset);

export default router;
