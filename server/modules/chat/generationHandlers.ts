import type { Request, Response } from "express";
import { db, newId, nextSortOrder, now } from "../../db.js";
import {
  autoIngestTextAttachmentsForChat,
  buildPromptContentWithAttachments,
  sanitizeAttachments,
  selectFirstResponderByMention
} from "./attachments.js";
import { activeAbortControllers, streamLlmResponse } from "./chatOrchestrator.js";
import { countProviderTokensDetailed } from "./providerExecution.js";
import { stashReplyVariant } from "./replyVariants.js";
import {
  getSettings,
  resolveBranch,
  type MessageRow,
  type ProviderRow,
  type UserPersonaPayload
} from "./routeHelpers.js";
import { getProviderRow } from "../../services/providerStore.js";

interface UserPersonaInput {
  name?: unknown;
  description?: unknown;
  personality?: unknown;
  scenario?: unknown;
}

function normalizeUserPersona(userPersona: UserPersonaInput | undefined, userName: unknown): UserPersonaPayload {
  return {
    name: String(userPersona?.name || userName || "User"),
    description: String(userPersona?.description || ""),
    personality: String(userPersona?.personality || ""),
    scenario: String(userPersona?.scenario || "")
  };
}

// Abort/interrupt stream
export function abortChatGeneration(req: Request<{ id: string }>, res: Response) {
  const chatId = req.params.id;
  const controller = activeAbortControllers.get(chatId);
  if (controller) {
    controller.abort();
    activeAbortControllers.delete(chatId);
    res.json({ ok: true, interrupted: true });
  } else {
    res.json({ ok: true, interrupted: false });
  }
}

export async function sendChatMessage(req: Request<{ id: string }>, res: Response) {
  const chatId = req.params.id;
  const { content, branchId: reqBranchId, userName, userPersona, attachments: rawAttachments, runtimeSystemPrompt, liveAvatar } = req.body;
  const branchId = resolveBranch(chatId, reqBranchId);
  const persona = normalizeUserPersona(userPersona, userName);
  const attachments = sanitizeAttachments(rawAttachments);

  // In multi-char mode, store who sent the message (user persona name)
  const chat = db.prepare("SELECT character_ids FROM chats WHERE id = ?").get(chatId) as { character_ids: string | null } | undefined;
  let charIds: string[] = [];
  try { charIds = JSON.parse(chat?.character_ids || "[]"); } catch { /* empty */ }
  const isMultiChar = charIds.length > 1;
  const senderName = (persona.name || "").trim() || "User";
  const settings = getSettings();
  const activeProviderId = String(settings.activeProviderId || "").trim();
  const activeProvider = activeProviderId
    ? getProviderRow<ProviderRow>(activeProviderId)
    : undefined;
  const userTokenCount = await countProviderTokensDetailed(
    activeProvider,
    buildPromptContentWithAttachments(String(content || ""), attachments)
  );

  // Insert user message — with character_name set to user persona name in multi-char mode
  const userId = newId();
  const userTs = now();
  db.prepare(
    "INSERT INTO messages (id, chat_id, branch_id, role, content, attachments, token_count, parent_id, deleted, created_at, character_name, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)"
  ).run(
    userId,
    chatId,
    branchId,
    "user",
    String(content || ""),
    JSON.stringify(attachments),
    userTokenCount.tokens,
    null,
    userTs,
    isMultiChar ? senderName : "",
    nextSortOrder(chatId, branchId)
  );

  db.prepare("UPDATE messages SET token_count_source = ? WHERE id = ?").run(userTokenCount.source, userId);

  void autoIngestTextAttachmentsForChat({
    chatId,
    messageId: userId,
    attachments,
    settings: settings as Record<string, unknown>
  });

  // In multi-char mode, pick first responder by mentioned character name (fallback: first in chat order)
  if (isMultiChar && charIds.length > 0) {
    const placeholders = charIds.map(() => "?").join(",");
    const rows = db.prepare(`SELECT id, name FROM characters WHERE id IN (${placeholders})`).all(...charIds) as { id: string; name: string }[];
    const nameById = new Map(rows.map((row) => [row.id, row.name]));
    const orderedNames = charIds
      .map((id) => nameById.get(id))
      .filter((name): name is string => Boolean(name));
    const firstResponder = selectFirstResponderByMention(String(content || ""), orderedNames) ?? orderedNames[0];
    await streamLlmResponse({
      chatId,
      branchId,
      res,
      parentMsgId: userId,
      overrideCharacterName: firstResponder,
      isAutoConvo: false,
      userPersona: persona,
      runtimeSystemPrompt: typeof runtimeSystemPrompt === "string" ? runtimeSystemPrompt : undefined,
      liveAvatar
    });
  } else {
    await streamLlmResponse({
      chatId,
      branchId,
      res,
      parentMsgId: userId,
      isAutoConvo: false,
      userPersona: persona,
      runtimeSystemPrompt: typeof runtimeSystemPrompt === "string" ? runtimeSystemPrompt : undefined,
      liveAvatar
    });
  }
}

export async function regenerateChatReply(req: Request<{ id: string }>, res: Response) {
  const chatId = req.params.id;
  const { branchId: reqBranchId, liveAvatar } = req.body ?? {};
  const branchId = resolveBranch(chatId, reqBranchId);

  // Regenerate must operate on the timeline tail only:
  // - tail assistant -> replace that assistant turn
  // - tail user -> keep history and generate a new assistant reply for that user
  const tail = db.prepare(
    "SELECT * FROM messages WHERE chat_id = ? AND branch_id = ? AND role IN ('user', 'assistant') AND deleted = 0 ORDER BY sort_order DESC, created_at DESC, id DESC LIMIT 1"
  ).get(chatId, branchId) as MessageRow | undefined;

  let parentMsgId: string | null = null;
  let overrideCharacterName: string | undefined;

  if (tail?.role === "assistant") {
    overrideCharacterName = tail.character_name || undefined;
    parentMsgId = tail.parent_id ?? null;
    if (!parentMsgId) {
      const previousUser = db.prepare(
        "SELECT id FROM messages WHERE chat_id = ? AND branch_id = ? AND role = 'user' AND deleted = 0 AND sort_order < ? ORDER BY sort_order DESC, created_at DESC, id DESC LIMIT 1"
      ).get(chatId, branchId, tail.sort_order) as { id: string } | undefined;
      parentMsgId = previousUser?.id ?? null;
    }
    // Keep the replaced reply so the user can switch back to it.
    stashReplyVariant(chatId, branchId, tail.id, parentMsgId);
  } else if (tail?.role === "user") {
    parentMsgId = tail.id;
  }

  await streamLlmResponse({
    chatId,
    branchId,
    res,
    parentMsgId,
    overrideCharacterName,
    liveAvatar
  });
}

/**
 * Generate another reply without a new user message: the next turn of a named
 * character, or "Continue" in a chat with one character (or none).
 */
export async function nextCharacterTurn(req: Request<{ id: string }>, res: Response) {
  const chatId = req.params.id;
  const { characterName, branchId: reqBranchId, isAutoConvo, userName, userPersona, runtimeSystemPrompt, liveAvatar } = req.body;
  const branchId = resolveBranch(chatId, reqBranchId);
  const persona = normalizeUserPersona(userPersona, userName);
  // Following a reply, not the user turn before it, keeps this reply's regenerated
  // variants apart from the variants of the reply it continues.
  const tail = db.prepare(
    "SELECT id FROM messages WHERE chat_id = ? AND branch_id = ? AND role IN ('user', 'assistant') AND deleted = 0 ORDER BY sort_order DESC, created_at DESC, id DESC LIMIT 1"
  ).get(chatId, branchId) as { id: string } | undefined;

  await streamLlmResponse({
    chatId,
    branchId,
    res,
    parentMsgId: tail?.id ?? null,
    overrideCharacterName: typeof characterName === "string" && characterName.trim() ? characterName : undefined,
    isAutoConvo,
    userPersona: persona,
    runtimeSystemPrompt: typeof runtimeSystemPrompt === "string" ? runtimeSystemPrompt : undefined,
    liveAvatar
  });
}
