import { Router, type Request, type Response } from "express";
import { db } from "../db.js";
import { CE_SUBSYSTEMS, type CeMemoryQuery, type CeSubsystem } from "../../src/shared/types/characterEngine.js";
import { getProfile, getSession, engineSettings, saveProfile, saveSession } from "../modules/characterEngine/config.js";
import { cancelAnalysis, chatParticipants, rebuildFrom, scheduleAnalysis, waitForIdle } from "../modules/characterEngine/pipeline.js";
import { listRetrievals } from "../modules/characterEngine/repository.js";
import {
  createManualBelief,
  createManualGoal,
  createManualMemory,
  deleteBelief,
  deleteGoal,
  deleteMemory,
  inspector,
  listRuns,
  memoriesPage,
  patchBelief,
  patchGoal,
  patchMemory,
  resetSubsystem,
  sessionOverview,
  setEventRevertedState,
  setFrozen,
  setManualState
} from "../modules/characterEngine/service.js";
import { getSettings, resolveBranch } from "../modules/chat/routeHelpers.js";

/*
 * Character engine API. GET routes only read: they never call a model or
 * start background work. Analysis/reflection runs are started by POSTs or by
 * accepted chat replies.
 */

const router = Router();

function chatExists(chatId: string) {
  return Boolean(db.prepare("SELECT 1 FROM chats WHERE id = ?").get(chatId));
}

function characterExists(characterId: string) {
  return Boolean(db.prepare("SELECT 1 FROM characters WHERE id = ?").get(characterId));
}

function chatBranch(req: Request, res: Response): { chatId: string; branchId: string } | null {
  const chatId = String(req.params.chatId || "");
  if (!chatExists(chatId)) {
    res.status(404).json({ error: "Chat not found" });
    return null;
  }
  const requested = String((req.query.branchId ?? req.body?.branchId) || "").trim() || undefined;
  if (requested && !db.prepare("SELECT 1 FROM branches WHERE id = ? AND chat_id = ?").get(requested, chatId)) {
    res.status(404).json({ error: "Branch not found" });
    return null;
  }
  return { chatId, branchId: resolveBranch(chatId, requested) };
}

function chatCharacter(req: Request, res: Response) {
  const scope = chatBranch(req, res);
  if (!scope) return null;
  const characterId = String(req.params.characterId || "");
  if (!chatParticipants(scope.chatId).some((item) => item.id === characterId)) {
    res.status(404).json({ error: "Character is not part of this chat" });
    return null;
  }
  return { ...scope, characterId };
}

function body(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
}

// --- profiles (per character, independent of chats)
router.get("/characters/:characterId/profile", (req, res) => {
  if (!characterExists(req.params.characterId)) { res.status(404).json({ error: "Character not found" }); return; }
  res.json(getProfile(req.params.characterId));
});

router.patch("/characters/:characterId/profile", (req, res) => {
  if (!characterExists(req.params.characterId)) { res.status(404).json({ error: "Character not found" }); return; }
  res.json(saveProfile(req.params.characterId, body(req)));
});

// --- session (per chat)
router.get("/chats/:chatId/overview", (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  res.json(sessionOverview(scope.chatId, scope.branchId, getSettings() as Record<string, unknown>));
});

router.patch("/chats/:chatId/session", (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  const settings = getSettings() as Record<string, unknown>;
  const engine = engineSettings(settings);
  const patch = body(req);
  const wasEnabled = getSession(scope.chatId, engine).enabled;
  const { frozen: _frozen, chatId: _chatId, ...allowed } = patch;
  const session = saveSession(scope.chatId, allowed, engine);
  if (!wasEnabled && session.enabled && patch.analyzeHistory === true) {
    void scheduleAnalysis(scope.chatId, scope.branchId, { force: true, backfill: true });
  }
  res.json(sessionOverview(scope.chatId, scope.branchId, settings));
});

router.post("/chats/:chatId/analyze", async (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  const payload = body(req);
  const backfill = payload.backfill === true;
  const promise = scheduleAnalysis(scope.chatId, scope.branchId, { force: true, backfill });
  if (payload.wait === true) await promise.catch(() => undefined);
  res.json(sessionOverview(scope.chatId, scope.branchId, getSettings() as Record<string, unknown>));
});

router.post("/chats/:chatId/cancel", (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  cancelAnalysis(scope.chatId, scope.branchId);
  res.json({ ok: true });
});

router.post("/chats/:chatId/rebuild", async (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  const payload = body(req);
  const ok = rebuildFrom(scope.chatId, scope.branchId, String(payload.fromMessageId || ""), getSettings() as Record<string, unknown>);
  if (!ok) { res.status(404).json({ error: "Message not found in this branch" }); return; }
  if (payload.wait === true) await waitForIdle(scope.chatId);
  res.json(sessionOverview(scope.chatId, scope.branchId, getSettings() as Record<string, unknown>));
});

router.get("/chats/:chatId/runs", (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  res.json(listRuns(scope.chatId, scope.branchId, 40));
});

router.get("/chats/:chatId/retrievals", (req, res) => {
  const scope = chatBranch(req, res);
  if (!scope) return;
  res.json(listRetrievals(scope.chatId, scope.branchId, 20));
});

// --- per character in a chat
router.get("/chats/:chatId/characters/:characterId", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  res.json(inspector(scope.chatId, scope.branchId, scope.characterId, getSettings() as Record<string, unknown>));
});

router.get("/chats/:chatId/characters/:characterId/memories", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  const query: CeMemoryQuery = {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    type: typeof req.query.type === "string" ? req.query.type as CeMemoryQuery["type"] : undefined,
    status: typeof req.query.status === "string" ? req.query.status as CeMemoryQuery["status"] : undefined,
    pinned: req.query.pinned === "true",
    limit: Number(req.query.limit) || 50,
    offset: Number(req.query.offset) || 0
  };
  res.json(memoriesPage(scope.chatId, scope.branchId, scope.characterId, query));
});

router.post("/chats/:chatId/characters/:characterId/memories", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  const memory = createManualMemory(scope.chatId, scope.branchId, scope.characterId, body(req));
  if (!memory) { res.status(400).json({ error: "content is required" }); return; }
  res.json(memory);
});

router.post("/chats/:chatId/characters/:characterId/beliefs", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  const id = createManualBelief(scope.chatId, scope.branchId, scope.characterId, body(req));
  if (!id) { res.status(400).json({ error: "statement is required" }); return; }
  res.json({ id });
});

router.post("/chats/:chatId/characters/:characterId/goals", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  const id = createManualGoal(scope.chatId, scope.branchId, scope.characterId, body(req));
  if (!id) { res.status(400).json({ error: "title is required" }); return; }
  res.json({ id });
});

router.post("/chats/:chatId/characters/:characterId/state", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  setManualState(scope.chatId, scope.branchId, scope.characterId, body(req));
  res.json(inspector(scope.chatId, scope.branchId, scope.characterId, getSettings() as Record<string, unknown>));
});

router.put("/chats/:chatId/characters/:characterId/frozen", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  const settings = getSettings() as Record<string, unknown>;
  setFrozen(scope.chatId, scope.branchId, scope.characterId, body(req).keys, settings);
  res.json(inspector(scope.chatId, scope.branchId, scope.characterId, settings));
});

router.post("/chats/:chatId/characters/:characterId/reset", (req, res) => {
  const scope = chatCharacter(req, res);
  if (!scope) return;
  const subsystem = String(body(req).subsystem || "") as CeSubsystem;
  if (!(CE_SUBSYSTEMS as readonly string[]).includes(subsystem) || subsystem === "personality") {
    res.status(400).json({ error: "Unknown subsystem" });
    return;
  }
  resetSubsystem(scope.chatId, scope.branchId, scope.characterId, subsystem);
  res.json(inspector(scope.chatId, scope.branchId, scope.characterId, getSettings() as Record<string, unknown>));
});

// --- individual records
router.patch("/memories/:id", (req, res) => {
  const memory = patchMemory(req.params.id, body(req));
  if (!memory) { res.status(404).json({ error: "Memory not found" }); return; }
  res.json(memory);
});

router.delete("/memories/:id", (req, res) => {
  res.status(deleteMemory(req.params.id) ? 200 : 404).json({ ok: true });
});

router.patch("/beliefs/:id", (req, res) => {
  res.status(patchBelief(req.params.id, body(req)) ? 200 : 404).json({ ok: true });
});

router.delete("/beliefs/:id", (req, res) => {
  res.status(deleteBelief(req.params.id) ? 200 : 404).json({ ok: true });
});

router.patch("/goals/:id", (req, res) => {
  res.status(patchGoal(req.params.id, body(req)) ? 200 : 404).json({ ok: true });
});

router.delete("/goals/:id", (req, res) => {
  res.status(deleteGoal(req.params.id) ? 200 : 404).json({ ok: true });
});

router.post("/events/:id/revert", (req, res) => {
  const event = setEventRevertedState(req.params.id, body(req).reverted !== false);
  if (!event) { res.status(404).json({ error: "Event not found" }); return; }
  res.json(event);
});

export default router;
