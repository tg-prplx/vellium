import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHARACTER_ENGINE_SETTINGS } from "../../../src/shared/characterEngineSettings.js";
import type { CeMemory, CeSubsystemFlags } from "../../../src/shared/types/characterEngine.js";
import type { db as EngineDatabase } from "../../db.js";
import type * as Pipeline from "./pipeline.js";
import type * as Repository from "./repository.js";
import type { getSettings as ReadSettings } from "../chat/routeHelpers.js";
import type { AnalysisInput } from "./analysis.js";

type Body = Record<string, any>;
type Kind = "chat" | "analysis" | "reflection" | "development" | "consolidation" | "provisional" | "embedding";
type Fixture = { chatId: string; branchId: string; characterId: string; name: string };
const execute = promisify(execFile);
const ce = "/api/character-engine";
const noSubsystems = Object.fromEntries(Object.keys(DEFAULT_CHARACTER_ENGINE_SETTINGS.subsystems).map(key => [key, false])) as CeSubsystemFlags;
type HelperReply = Body | string;
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

// Node 20 is supported, so these test gates cannot require Promise.withResolvers.
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function refs(body: Body): string[] {
  const prompt = String(body.messages?.at(-1)?.content || "").split("NEW messages to analyze").at(-1) || "";
  return prompt.split("\n").flatMap(line => {
    try {
      const message = JSON.parse(line);
      return typeof message.ref === "string" && /^m\d+$/.test(message.ref) ? [message.ref] : [];
    } catch { return []; }
  });
}

function analysis(name: string, label: string, body: Body = {}): Body {
  const source = refs(body).at(-1) || "m2";
  return {
    characters: [{ name, perceived: true,
      memories: [{ type: "episodic", content: label, importance: 0.7, emotional_impact: 0.3, source: [source], entities: ["User"] }],
      emotions: [{ deltas: { happiness: 0.3 }, intensity: 0.5, reason: label, source }],
      relationships: [{ target: "User", deltas: { trust: 0.1 }, interpretation: label, source }],
      beliefs: [{ statement: `${label} is true`, kind: "observed", source: [source] }],
      goals: [{ title: `Investigate ${label}`, kind: "intention", horizon: "short", priority: 0.6, source }]
    }], story_minutes_elapsed: 3, scene: "Observatory", scene_ended: false
  };
}

describe.sequential("character engine HTTP and persistence integration", () => {
  let folder: string, base: string, providerUrl: string;
  let appServer: Server, providerServer: Server;
  let db: typeof EngineDatabase;
  let pipeline: typeof Pipeline;
  let repository: typeof Repository;
  let getSettings: typeof ReadSettings;
  const originalEnv = { SLV_DATA_DIR: process.env.SLV_DATA_DIR, ELECTRON_SERVE_STATIC: process.env.ELECTRON_SERVE_STATIC };
  const calls: Array<{ kind: Kind; body: Body; heldHelpers: number }> = [];
  const fixtures: Fixture[] = [];
  const characterIds: string[] = [];
  const requests = new Set<Promise<unknown>>();
  const gates: Array<{ kind: Kind; entered: Deferred<Body>; released: Deferred<void>; reply: unknown; used: boolean; open: boolean }> = [];
  let analysisReply: HelperReply | ((body: Body) => HelperReply);
  let reflectionReply: unknown;
  let developmentReply: Body;
  let consolidationReply: unknown;
  let helperStatus = 200;
  let chatReply = "The telescope revealed a comet.";

  const listen = async (server: Server) => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected an ephemeral TCP listener");
    return `http://127.0.0.1:${address.port}`;
  };
  const request = (path: string, body?: unknown, method = "POST") => fetch(base + path, {
    method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = async (path: string, body?: unknown, method = "POST"): Promise<any> => {
    const response = await request(path, body, method);
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  const patchEngine = (patch: Body) => json("/api/settings", { characterEngine: patch }, "PATCH");
  const inspect = (f: Fixture) => json(`${ce}/chats/${f.chatId}/characters/${f.characterId}?branchId=${f.branchId}`, undefined, "GET");
  const memories = (f: Fixture): Promise<{ items: CeMemory[]; total: number }> => json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/memories?branchId=${f.branchId}&status=all`, undefined, "GET");
  const timeline = (f: Fixture): Promise<Body[]> => json(`/api/chats/${f.chatId}/timeline?branchId=${f.branchId}`, undefined, "GET");
  const analyze = (f: Fixture, extra: Body = {}) => json(`${ce}/chats/${f.chatId}/analyze`, { branchId: f.branchId, wait: true, ...extra });
  const session = (f: Fixture, patch: Body) => json(`${ce}/chats/${f.chatId}/session`, { branchId: f.branchId, ...patch }, "PATCH");
  const manual = (f: Fixture, content: string) => json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/memories`, { branchId: f.branchId, content, importance: 0.8, pinned: true });
  const count = (table: string, f: Fixture, character = false) => {
    const row = db.prepare<unknown[], { n: number }>(`SELECT count(*) AS n FROM ${table} WHERE chat_id = ? AND branch_id = ?${character ? " AND character_id = ?" : ""}`)
      .get(...(character ? [f.chatId, f.branchId, f.characterId] : [f.chatId, f.branchId]))!;
    return row.n;
  };
  const modelCalls = (kind: Kind) => calls.filter(call => call.kind === kind);
  const pause = (kind: Kind, reply: unknown) => {
    const gate = { kind, entered: deferred<Body>(), released: deferred<void>(), reply, used: false, open: false };
    void gate.released.promise.then(() => { gate.open = true; });
    gates.push(gate);
    return gate;
  };
  const track = <T>(promise: Promise<T>): Promise<T> => {
    requests.add(promise);
    void promise.finally(() => requests.delete(promise)).catch(() => undefined);
    return promise;
  };
  const send = async (f: Fixture, content = "Look at the comet", wait = true) => {
    const response = await request(`/api/chats/${f.chatId}/send`, { branchId: f.branchId, content });
    expect(response.status).toBe(200);
    const stream = await response.text();
    expect(stream).toContain('"type":"done"');
    if (wait) await pipeline.waitForIdle(f.chatId);
    return timeline(f);
  };
  const fixture = async (name = "Ada", characterId?: string): Promise<Fixture> => {
    if (!characterId) {
      const character = await json("/api/characters/import", { rawJson: JSON.stringify({ spec: "chara_card_v2", spec_version: "2.0", data: { name, description: "An astronomer", first_mes: "" } }) });
      characterId = character.id;
      characterIds.push(characterId!);
    }
    const chat = await json("/api/chats", { title: `Engine ${name}`, characterId });
    const branches = await json(`/api/chats/${chat.id}/branches`, undefined, "GET");
    const f = { chatId: chat.id, branchId: branches[0].id, characterId: characterId!, name };
    fixtures.push(f);
    return f;
  };
  const seedHistory = (f: Fixture, turns: number, eligible = 1) => {
    const insert = db.prepare("INSERT INTO messages (id, chat_id, branch_id, role, content, parent_id, deleted, created_at, sort_order, ce_eligible, token_count) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0)");
    const ids: string[] = [];
    db.transaction(() => {
      for (let i = 0; i < turns; i++) {
        const user = `${f.chatId}:u${i}`, assistant = `${f.chatId}:a${i}`;
        insert.run(user, f.chatId, f.branchId, "user", `Observed event ${i}`, null, "2026-01-01T00:00:00.000Z", i * 2 + 1, 1);
        insert.run(assistant, f.chatId, f.branchId, "assistant", `Confirmed event ${i}`, user, "2026-01-01T00:00:00.000Z", i * 2 + 2, eligible);
        ids.push(user, assistant);
      }
    })();
    return ids;
  };
  const seedMemory = (f: Fixture, content: string, source: string, position: number, extra: Body = {}) => repository.insertMemory(f, {
    type: "episodic", content, importance: 0.5, emotionalImpact: 0, confidence: 0.8, entities: ["comet"], tags: [],
    sourceMessageIds: [source], anchorMessageId: source, position, origin: "analysis", ...extra
  });

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "vellium-character-engine-"));
    process.env.SLV_DATA_DIR = folder;
    process.env.ELECTRON_SERVE_STATIC = "0";
    vi.resetModules();
    // Load the app only after installing the isolated data root; static imports would open a different database.
    const { createApp } = await import("../../app/createApp.js");
    db = (await import("../../db.js")).db;
    pipeline = await import("./pipeline.js");
    repository = await import("./repository.js");
    getSettings = (await import("../chat/routeHelpers.js")).getSettings;
    providerServer = createServer(async (req, res) => {
      try {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body: Body = raw ? JSON.parse(raw) : {};
        const system = String(body.messages?.[0]?.content || "");
        const kind: Kind = req.url?.endsWith("/embeddings") ? "embedding" : body.stream ? "chat"
          : system.includes("Character state analysis task") ? "analysis" : system.includes("Character reflection task") ? "reflection"
          : system.includes("Character development task") ? "development" : system.includes("Memory consolidation task") ? "consolidation" : "provisional";
        calls.push({ kind, body, heldHelpers: gates.filter(gate => gate.kind !== "chat" && gate.used && !gate.open).length });
        let reply = kind === "analysis" ? typeof analysisReply === "function" ? analysisReply(body) : analysisReply
          : kind === "reflection" ? reflectionReply : kind === "development" ? developmentReply : kind === "consolidation" ? consolidationReply : { deltas: {}, intensity: 0 };
        const gate = gates.find(item => !item.used && item.kind === kind);
        if (kind === "chat") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chatReply } }] })}\n\n`);
        }
        if (gate) {
          gate.used = true;
          gate.entered.resolve(body);
          const closed = deferred<void>();
          const onClose = () => closed.resolve();
          res.once("close", onClose);
          await Promise.race([gate.released.promise, closed.promise]);
          res.off("close", onClose);
          reply = gate.reply;
        }
        if (res.destroyed || res.writableEnded) return;
        if (kind === "chat") { res.end("data: [DONE]\n\n"); return; }
        res.setHeader("Content-Type", "application/json");
        if (kind === "embedding") {
          const inputs = Array.isArray(body.input) ? body.input : [body.input];
          res.end(JSON.stringify({ data: inputs.map((_: unknown, index: number) => ({ index, embedding: [1, 0.2, 0.1] })) }));
        } else if (helperStatus !== 200) {
          res.writeHead(helperStatus);
          res.end(JSON.stringify({ error: { message: "Deliberate helper failure" } }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { content: typeof reply === "string" ? reply : JSON.stringify(reply) } }] }));
        }
      } catch (error) {
        if (!res.destroyed) { res.writeHead(500); res.end(String(error)); }
      }
    });
    providerUrl = await listen(providerServer);
    appServer = createServer(createApp());
    base = await listen(appServer);
    await json("/api/providers", { id: "engine-http", name: "Engine HTTP fixture", baseUrl: providerUrl + "/v1", apiKey: "", providerType: "openai" });
  }, 20_000);

  beforeEach(async () => {
    calls.length = 0;
    gates.length = 0;
    analysisReply = { characters: [] };
    reflectionReply = { insights: [] };
    developmentReply = { trait_proposals: [] };
    consolidationReply = { merged: [] };
    helperStatus = 200;
    chatReply = "The telescope revealed a comet.";
    await json("/api/settings", {
      activeProviderId: "engine-http", activeModel: "main-chat", characterStateProviderId: "engine-http", characterStateModel: "state-helper",
      ragProviderId: "engine-http", ragModel: "test-embedding", ragEnabled: false, toolCallingEnabled: false, rpReasoningEnabled: false,
      contextWindowSize: 8192, contextMaxMessages: 0, replySuggestionsEnabled: false,
      characterEngine: { ...DEFAULT_CHARACTER_ENGINE_SETTINGS, enabled: true, enableForNewChats: true, mode: "balanced", analysisEveryTurns: 1,
        subsystems: { ...DEFAULT_CHARACTER_ENGINE_SETTINGS.subsystems, reflection: false } }
    }, "PATCH");
  });

  afterEach(async () => {
    for (const gate of gates) gate.released.resolve();
    for (const f of fixtures) pipeline.cancelAnalysis(f.chatId, f.branchId);
    await Promise.allSettled([...requests]);
    await pipeline.waitForIdle();
    for (const f of fixtures.splice(0)) await json(`/api/chats/${f.chatId}`, undefined, "DELETE");
    for (const id of characterIds.splice(0)) await json(`/api/characters/${id}`, undefined, "DELETE");
  });

  afterAll(async () => {
    for (const gate of gates) gate.released.resolve();
    if (pipeline) await pipeline.waitForIdle();
    await Promise.all([appServer, providerServer].filter(Boolean).map(server => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
    })));
    db?.close();
    if (folder) rmSync(folder, { recursive: true, force: true });
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it("generates normally with the master off without helper, embeddings, retrievals, or analysis", async () => {
    const f = await fixture();
    await manual(f, "Ada knows the hidden comet coordinates.");
    await patchEngine({ enabled: false });
    analysisReply = body => analysis(f.name, "Must not be learned", body);
    const rows = await send(f);
    await analyze(f, { backfill: true });
    expect(rows.at(-1)?.content).toBe(chatReply);
    expect(modelCalls("chat")).toHaveLength(1);
    expect(calls.filter(call => call.kind !== "chat")).toEqual([]);
    expect(JSON.stringify(modelCalls("chat")[0].body.messages)).not.toContain("hidden comet coordinates");
    for (const table of ["ce_events", "ce_analysis_log", "ce_runs", "ce_retrievals"]) expect(count(table, f)).toBe(0);
  });

  it("pauses in Light RP by default and runs there once the chat allows it", async () => {
    const f = await fixture();
    await manual(f, "LIGHT_RP_ENGINE_PRIVATE_MEMORY");
    await json("/api/rp/scene-state", { chatId: f.chatId, chatMode: "light_rp", pureChatMode: false });
    const paused = await json(`${ce}/chats/${f.chatId}/overview`, undefined, "GET");
    expect(paused).toMatchObject({ chatMode: "light_rp", pausedFor: "light_rp", runInLightRp: false, session: { lightRp: null } });
    analysisReply = body => analysis(f.name, "Light RP must not be learned while paused", body);
    const pausedRows = await send(f, "LIGHT_RP_PAUSED_TURN");
    expect(calls.map(call => call.kind)).toEqual(["chat"]);
    expect(JSON.stringify(modelCalls("chat")[0].body.messages)).not.toContain("LIGHT_RP_ENGINE_PRIVATE_MEMORY");
    expect(db.prepare<[string], { ce_eligible: number }>("SELECT ce_eligible FROM messages WHERE id = ?").get(pausedRows.at(-1)!.id)!.ce_eligible).toBe(0);

    const allowed = await json(`${ce}/chats/${f.chatId}/session`, { branchId: f.branchId, lightRp: true }, "PATCH");
    expect(allowed).toMatchObject({ pausedFor: null, runInLightRp: true, session: { lightRp: true } });
    const runningRows = await send(f, "LIGHT_RP_ALLOWED_TURN");
    expect(JSON.stringify(modelCalls("chat").at(-1)!.body.messages)).toContain("LIGHT_RP_ENGINE_PRIVATE_MEMORY");
    expect(db.prepare<[string], { ce_eligible: number }>("SELECT ce_eligible FROM messages WHERE id = ?").get(runningRows.at(-1)!.id)!.ce_eligible).toBe(1);

    await json(`${ce}/chats/${f.chatId}/session`, { branchId: f.branchId, lightRp: null }, "PATCH");
    await patchEngine({ runInLightRp: true });
    expect(await json(`${ce}/chats/${f.chatId}/overview`, undefined, "GET")).toMatchObject({ pausedFor: null, runInLightRp: true, session: { lightRp: null } });
  });

  it("keeps Pure Chat out of engine context and historical learning even after returning to roleplay", async () => {
    const f = await fixture();
    await manual(f, "ONLY_RP_ENGINE_PRIVATE_MEMORY");
    const overview = await json(`${ce}/chats/${f.chatId}/overview`, undefined, "GET");
    expect(overview).toMatchObject({ globalEnabled: true, session: { enabled: true } });
    await json("/api/rp/scene-state", { chatId: f.chatId, chatMode: "pure_chat", pureChatMode: true });
    chatReply = "PURE_CHAT_ASSISTANT_NON_STORY_FACT";
    analysisReply = body => analysis(f.name, "Pure Chat must never become story evidence", body);
    const pureRows = await send(f, "PURE_CHAT_USER_NON_STORY_SECRET");
    await analyze(f, { backfill: true });
    expect(pureRows.at(-1)?.content).toBe(chatReply);
    expect(calls.map(call => call.kind)).toEqual(["chat"]);
    expect(JSON.stringify(modelCalls("chat")[0].body.messages)).not.toContain("ONLY_RP_ENGINE_PRIVATE_MEMORY");
    const assistant = db.prepare<[string], { ce_eligible: number }>("SELECT ce_eligible FROM messages WHERE id = ?").get(pureRows.at(-1)!.id)!;
    expect(assistant.ce_eligible).toBe(0);
    expect(repository.branchMessages(f.chatId, f.branchId)).toEqual([]);
    for (const table of ["ce_events", "ce_beliefs", "ce_goals", "ce_retrievals"]) expect(count(table, f)).toBe(0);
    await json("/api/rp/scene-state", { chatId: f.chatId, chatMode: "rp", pureChatMode: false });
    await analyze(f);
    await analyze(f, { backfill: true });
    expect(calls.map(call => call.kind)).toEqual(["chat"]);
    chatReply = "The roleplay observatory reopened.";
    analysisReply = body => analysis(f.name, "Ada discovered a legitimate star atlas", body);
    await send(f, "ROLEPLAY_CONFIRMED_EVIDENCE: discover the new star atlas.");
    expect(modelCalls("analysis")).toHaveLength(1);
    expect(JSON.stringify(modelCalls("analysis"))).not.toContain("PURE_CHAT_ASSISTANT_NON_STORY_FACT");
    expect(JSON.stringify(modelCalls("analysis"))).not.toContain("PURE_CHAT_USER_NON_STORY_SECRET");
    expect(repository.listVisibleMemories(f).map(memory => memory.content)).toEqual([
      "ONLY_RP_ENGINE_PRIVATE_MEMORY", "Ada discovered a legitimate star atlas"
    ]);
  });

  it("injects bounded recalled memory and commits a real completed HTTP generation once", async () => {
    const f = await fixture();
    const known = await manual(f, "Ada hid the brass telescope key under the observatory stairs.");
    const other = await fixture("Bram");
    await manual(other, "BRAM_PRIVATE_OBSERVATORY_PASSWORD");
    analysisReply = body => analysis(f.name, "Ada discovered a bright comet", body);
    await send(f, "Where is the brass telescope key?");
    expect(modelCalls("analysis")).toHaveLength(1);
    expect(modelCalls("analysis")[0].body.model).toBe("state-helper");
    expect(modelCalls("chat")[0].body.model).toBe("main-chat");
    expect(modelCalls("embedding").length).toBeGreaterThan(0);
    const messages = modelCalls("chat")[0].body.messages as Body[];
    expect(messages[0].content).not.toContain("BRAM_PRIVATE_OBSERVATORY_PASSWORD");
    expect(messages[0].content).not.toContain(f.characterId);
    expect(messages[0].content).not.toContain(known.id);
    expect(messages[0].content).not.toMatch(/(?:importance|trust|valence|score)\s*[:=]\s*-?\d/i);
    expect(messages.filter(message => message.role === "system")).toHaveLength(1);
    expect(messages[0].content).toContain("observatory stairs");
    const inspector = await inspect(f);
    expect(inspector.emotionHistory).toHaveLength(1);
    expect(inspector.relationshipHistory).toHaveLength(1);
    expect(inspector.beliefs[0].statement).toContain("bright comet");
    expect(inspector.goals[0].title).toContain("bright comet");
    const traces = await json(`${ce}/chats/${f.chatId}/retrievals?branchId=${f.branchId}`, undefined, "GET");
    expect(traces[0].memories.map((item: Body) => item.memoryId)).toContain(known.id);
    expect(traces[0].usedTokens).toBeLessThanOrEqual(traces[0].budget);
    const before = count("ce_events", f);
    await analyze(f);
    expect(modelCalls("analysis")).toHaveLength(1);
    expect(count("ce_events", f)).toBe(before);
  });

  it.each(["global", "session", "profile"] as const)("honors all-off %s subsystem gates without helper or embedding work", async layer => {
    const f = await fixture();
    await manual(f, "Only enabled memory may reveal this secret.");
    if (layer === "global") await patchEngine({ subsystems: noSubsystems });
    else if (layer === "session") await session(f, { subsystems: noSubsystems });
    else await json(`${ce}/characters/${f.characterId}/profile`, { subsystems: noSubsystems }, "PATCH");
    await send(f);
    await analyze(f);
    expect(calls.map(call => call.kind)).toEqual(["chat"]);
    expect(count("ce_events", f)).toBe(0);
    expect(JSON.stringify(modelCalls("chat")[0].body.messages)).not.toContain("reveal this secret");
  });

  it("lets disabled subsystems reject helper proposals independently of the remaining ones", async () => {
    const f = await fixture();
    await patchEngine({ subsystems: { ...noSubsystems, beliefs: true } });
    analysisReply = body => analysis(f.name, "The moon is hollow", body);
    await send(f);
    expect((await inspect(f)).beliefs).toHaveLength(1);
    expect((await memories(f)).items).toEqual([]);
    expect(count("ce_events", f)).toBe(0);
    expect(count("ce_goals", f)).toBe(0);
    expect(modelCalls("embedding")).toHaveLength(0);
  });

  it("keeps historical attendance private when an absent character returns and history is rebuilt", async () => {
    const f = await fixture();
    const bram = await fixture("Bram");
    await json(`/api/chats/${f.chatId}/characters`, { characterIds: [f.characterId, bram.characterId] }, "PATCH");
    await session(f, { absentCharacterIds: [bram.characterId] });
    analysisReply = body => {
      const prompt = String(body.messages.at(-1).content);
      const name = prompt.includes('- "Bram"') ? "Bram" : f.name;
      return analysis(name, prompt.includes("PRIVATE_ORBIT_CIPHER") ? `${name} learned PRIVATE_ORBIT_CIPHER` : `${name} learned the public constellation`, body);
    };
    const privateRows = await send(f, "PRIVATE_ORBIT_CIPHER: whispered only while Bram was absent");
    const attendance = db.prepare<[string], { ce_participants: string }>("SELECT ce_participants FROM messages WHERE id = ?").get(privateRows.at(-1)!.id)!;
    expect(JSON.parse(attendance.ce_participants)).toEqual([f.characterId]);
    await session(f, { absentCharacterIds: [] });
    await send(f, "The public constellation is now visible to everyone.");
    await json(`${ce}/chats/${f.chatId}/rebuild`, { branchId: f.branchId, fromMessageId: privateRows[0].id, wait: true });
    const bramCalls = modelCalls("analysis").filter(call => String(call.body.messages.at(-1).content).includes('- "Bram"'));
    expect(bramCalls.length).toBeGreaterThan(0);
    expect(JSON.stringify(bramCalls)).not.toContain("PRIVATE_ORBIT_CIPHER");
    const knownByBram = repository.listVisibleMemories({ ...f, characterId: bram.characterId });
    expect(knownByBram.map(memory => memory.content)).toEqual(["Bram learned the public constellation"]);
    expect(repository.listVisibleMemories(f).some(memory => memory.content.includes("PRIVATE_ORBIT_CIPHER"))).toBe(true);
  });

  it("keeps a missed exchange out of the returning speaker's provider request and preview", async () => {
    const anna = await fixture("Anna");
    const nina = await fixture("Nina");
    const boris = await fixture("Boris");
    const { chatId, branchId } = anna;
    await json(`/api/chats/${chatId}/characters`, { characterIds: [anna.characterId, nina.characterId, boris.characterId] }, "PATCH");
    await patchEngine({ analysisEveryTurns: 10 });
    await send(anna, "Everyone meets at the station.");
    await session(anna, { absentCharacterIds: [boris.characterId] });
    chatReply = "Nina, the spare key is in locker 37.";
    const rows = await send(anna, "Anna, whisper the location to Nina.");
    await json(`/api/chats/${chatId}/context`, { branchId, config: { summary: "PRIVATE_SUMMARY: key location" } }, "PATCH");
    await session(anna, { absentCharacterIds: [] });
    const fork = await json(`/api/chats/${chatId}/fork`, { parentMessageId: rows.at(-1)!.id });
    chatReply = "The train is late.";
    const response = await request(`/api/chats/${chatId}/next-turn`, { branchId, characterName: "Boris", isAutoConvo: true });
    expect(await response.text()).toContain('"type":"done"');
    const prompt = () => JSON.stringify(modelCalls("chat").at(-1)!.body.messages);
    expect(prompt()).toContain("Everyone meets at the station");
    expect(prompt()).not.toMatch(/whisper the location|locker 37|PRIVATE_SUMMARY/);

    const draft = "Boris, when is the train due?";
    const preview = await json(`/api/chats/${chatId}/context/preview`, { branchId: fork.id, draft });
    expect(preview.config.summary).toContain("PRIVATE_SUMMARY");
    expect(preview.effective.summary).toBe("");
    expect(JSON.stringify(preview.messages)).toContain(draft);
    expect(JSON.stringify([preview.messages, preview.history, preview.sections])).not.toMatch(/whisper the location|locker 37|PRIVATE_SUMMARY/);
    await send(anna, draft);
    expect(prompt()).toContain(draft);
    expect(prompt()).not.toMatch(/whisper the location|locker 37|PRIVATE_SUMMARY/);
    await send(anna, "Nina, do you remember?");
    expect(prompt()).toContain("locker 37");
    expect(prompt()).toContain("PRIVATE_SUMMARY");
    expect((await timeline(anna)).map(row => row.content)).toContain("Nina, the spare key is in locker 37.");
  });

  it("distinguishes legacy history from empty or damaged attendance before budgeting the default speaker's prompt", async () => {
    const f = await fixture();
    const ids = seedHistory(f, 2);
    const setAttendance = db.prepare("UPDATE messages SET ce_participants = ? WHERE id = ?");
    setAttendance.run(JSON.stringify([f.characterId]), ids[1]);
    setAttendance.run("[]", ids[2]);
    setAttendance.run("broken", ids[3]);
    const path = `/api/chats/${f.chatId}/context`;
    await json(path, { branchId: f.branchId, config: { maxMessages: 2 } }, "PATCH");
    const preview = async () => json(`${path}/preview`, { branchId: f.branchId, draft: "New question" });
    const present = await preview();
    expect(present.history.map((row: Body) => row.id)).toEqual([ids[0], ids[1], "__draft__"]);
    expect(JSON.stringify(present.messages)).toContain("Confirmed event 0");
    expect(JSON.stringify(present.messages)).not.toContain("event 1");
    await session(f, { absentCharacterIds: [f.characterId] });
    expect((await preview()).history.map((row: Body) => row.id)).toEqual([ids[1]]);
    await patchEngine({ enabled: false });
    expect((await preview()).history.map((row: Body) => row.id)).toEqual([...ids, "__draft__"]);
  });

  it("keeps missed attachments out of retrieval without hiding shared documents or the witness's copy", async () => {
    const f = await fixture();
    const bram = await fixture("Bram");
    const path = `/api/chats/${f.chatId}`;
    await json(`${path}/characters`, { characterIds: [f.characterId, bram.characterId] }, "PATCH");
    await session(f, { absentCharacterIds: [bram.characterId] });
    const collection = await json("/api/rag/collections", { name: "Station", scope: "chat" });
    const documents = `/api/rag/collections/${collection.id}/documents`;
    try {
      await json(`${path}/rag`, { enabled: true, collectionIds: [collection.id] }, "PATCH");
      await json(documents, { title: "Timetable", text: "Station PUBLIC_TIMETABLE" });
      const response = await request(`${path}/send`, { branchId: f.branchId, content: "Read this note.",
        attachments: [{ id: "note", filename: "note.txt", type: "text", content: "Station PRIVATE_ATTACHMENT" }] });
      expect(await response.text()).toContain('"type":"done"');
      await pipeline.waitForIdle(f.chatId);
      await vi.waitFor(async () => expect(await json(documents, undefined, "GET")).toHaveLength(2));
      await session(f, { absentCharacterIds: [] });
      await json(`${path}/context`, { branchId: f.branchId, config: { maxMessages: 1 } }, "PATCH");
      const returned = await send(f, "Bram, station?");
      expect(returned.at(-1)!.ragSources.map((source: Body) => source.documentTitle)).toEqual(["Timetable"]);
      const prompt = JSON.stringify(modelCalls("chat").at(-1)!.body.messages);
      expect(prompt).toContain("PUBLIC_TIMETABLE");
      expect(prompt).not.toContain("PRIVATE_ATTACHMENT");
      await send(f, "Ada, station?");
      expect(JSON.stringify(modelCalls("chat").at(-1)!.body.messages)).toContain("PRIVATE_ATTACHMENT");
    } finally {
      await json(`/api/rag/collections/${collection.id}`, undefined, "DELETE");
    }
  });

  it("deduplicates memories, exposes contradictions, and isolates absent characters and other chats", async () => {
    const f = await fixture();
    const absent = await fixture("Bram");
    await json(`/api/chats/${f.chatId}/characters`, { characterIds: [f.characterId, absent.characterId] }, "PATCH");
    await session(f, { absentCharacterIds: [absent.characterId] });
    await manual(absent, "PRIVATE_OTHER_CHAT_VAULT_CODE");
    analysisReply = body => {
      const result = analysis(f.name, "Ada saw the western gate locked", body);
      result.characters[0].memories.push({ ...result.characters[0].memories[0] });
      result.characters.push(analysis("Bram", "Bram learned a private whisper", body).characters[0]);
      result.characters.push(analysis("Unknown intruder", "Invented character", body).characters[0]);
      return result;
    };
    await send(f, "The western gate is locked.");
    const original = (await memories(f)).items;
    expect(original).toHaveLength(1);
    expect(repository.listVisibleMemories({ ...f, characterId: absent.characterId })).toEqual([]);
    expect(JSON.stringify(calls)).not.toContain("PRIVATE_OTHER_CHAT_VAULT_CODE");
    analysisReply = body => {
      const result = analysis(f.name, "A guard opened the eastern portcullis and disproved the earlier report", body);
      const prompt = String(body.messages.at(-1).content);
      const ref = prompt.match(/\[(M\d+)\] Ada saw the western gate locked/)?.[1];
      expect(ref).toBeDefined();
      result.characters[0].memories[0].contradicts = [ref];
      return result;
    };
    await send(f, "The report was wrong; another gate is open.");
    const updated = (await memories(f)).items;
    expect(updated.find(item => item.id === original[0].id)?.status).toBe("contested");
    expect(updated.find(item => item.id !== original[0].id)?.contradicts).toEqual([original[0].id]);
  });

  it("forks source and memory links plus belief/goal event targets onto copied message IDs", async () => {
    const f = await fixture();
    analysisReply = body => analysis(f.name, "Ada found the comet logbook", body);
    const rows = await send(f);
    const first = (await memories(f)).items[0];
    const reflection = seedMemory(f, "The comet logbook changed Ada's view", rows[1].id, 2, { type: "reflective", origin: "reflection", sourceMemoryIds: [first.id], contradicts: [first.id] });
    const state = await inspect(f);
    repository.insertEvent(f, { kind: "belief", target: state.beliefs[0].id, payload: { delta: -0.1 }, anchorMessageId: rows[1].id, position: 2, idempotencyKey: "fork-belief" });
    repository.insertEvent(f, { kind: "goal", target: state.goals[0].id, payload: { progressDelta: 0.4 }, anchorMessageId: rows[1].id, position: 2, idempotencyKey: "fork-goal" });
    const branch = await json(`/api/chats/${f.chatId}/fork`, { parentMessageId: rows[1].id, name: "Alternative orbit" });
    const fork = { ...f, branchId: branch.id };
    const copiedRows = await timeline(fork);
    expect(copiedRows.map(row => row.id)).not.toEqual(rows.map(row => row.id));
    const copied = (await memories(fork)).items;
    expect(copied).toHaveLength(2);
    const copiedFirst = copied.find(item => item.content === first.content)!;
    const copiedReflection = copied.find(item => item.content === reflection.content)!;
    expect(copiedReflection.sourceMemoryIds).toEqual([copiedFirst.id]);
    expect(copiedReflection.contradicts).toEqual([copiedFirst.id]);
    for (const memory of copied) {
      expect(memory.anchorMessageId).toBe(copiedRows[1].id);
      expect(memory.sourceMessageIds).toEqual([copiedRows[1].id]);
    }
    const copiedState = await inspect(fork);
    expect(copiedState.beliefs[0].id).not.toBe(state.beliefs[0].id);
    expect(copiedState.beliefs[0].confidence).toBeCloseTo(state.beliefs[0].confidence - 0.1);
    expect(copiedState.goals[0].progress).toBeCloseTo(0.4);
    const before = modelCalls("analysis").length;
    await analyze(fork);
    expect(modelCalls("analysis")).toHaveLength(before);
    await json(`/api/chats/${f.chatId}/branches/${branch.id}`, undefined, "DELETE");
    for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_analysis_log"]) expect(count(table, fork)).toBe(0);
    expect((await memories(f)).items).toHaveLength(2);
  });

  it("replaces regenerated knowledge and reanalyzes the selected reply variant without leaking the hidden one", async () => {
    const f = await fixture();
    chatReply = "OLD_VARIANT: the comet is blue.";
    analysisReply = body => analysis(f.name, String(body.messages.at(-1).content).includes("NEW_VARIANT") ? "Ada observed a crimson meteor" : "Ada catalogued a blue comet", body);
    const old = await send(f);
    chatReply = "NEW_VARIANT: a crimson meteor arrived.";
    const response = await request(`/api/chats/${f.chatId}/regenerate`, { branchId: f.branchId });
    expect(await response.text()).toContain('"type":"done"');
    await pipeline.waitForIdle(f.chatId);
    const regenerated = await timeline(f);
    expect(regenerated.at(-1)?.id).not.toBe(old.at(-1)?.id);
    expect(repository.listVisibleMemories(f).map(item => item.content)).toEqual(["Ada observed a crimson meteor"]);
    await json(`/api/chats/${f.chatId}/variants`, { branchId: f.branchId, messageId: regenerated.at(-1)?.id, direction: -1 });
    await analyze(f);
    expect((await timeline(f)).at(-1)?.id).toBe(old.at(-1)?.id);
    expect(repository.listVisibleMemories(f).map(item => item.content)).toEqual(["Ada catalogued a blue comet"]);
  });

  it("invalidates every future dependent subsystem when old history changes, preserving manual notes and other branches", async () => {
    const f = await fixture();
    const ids = seedHistory(f, 3);
    repository.markAnalyzed(f.chatId, f.branchId, ids, "done");
    const first = seedMemory(f, "A false initial premise", ids[1], 2);
    seedMemory(f, "A future deduction depending on that premise", ids[5], 6, { type: "reflective", origin: "reflection", sourceMessageIds: [ids[1], ids[5]], sourceMemoryIds: [first.id] });
    seedMemory(f, "A consolidated account based on both turns", ids[5], 6, { origin: "consolidation", sourceMessageIds: [ids[1], ids[5]], sourceMemoryIds: [first.id] });
    const belief = repository.insertBelief(f, { subject: "comet", statement: "The premise is reliable", kind: "observed", confidence: 0.8, source: "", entities: [], anchorMessageId: ids[5], position: 6 });
    const goal = repository.insertGoal(f, { title: "Follow the false premise", description: "", kind: "intention", horizon: "long", priority: 0.7, completionCriteria: "", anchorMessageId: ids[5], position: 6 });
    for (const [kind, target, payload] of [["emotion", "", { deltas: { fear: 0.4 } }], ["relationship", "user", { deltas: { trust: -0.2 } }], ["trait", "openness", { deltas: { openness: 0.02 }, evidence: 3 }], ["trait_note", "", { note: "Learned from false history" }], ["belief", belief, { delta: 0.1 }], ["goal", goal, { progressDelta: 0.5 }]] as const) {
      repository.insertEvent(f, { kind, target, payload, anchorMessageId: ids[5], position: 6, idempotencyKey: `future:${kind}` });
    }
    await manual(f, "Keep this manually curated observation.");
    const branch = await json(`/api/chats/${f.chatId}/fork`, { parentMessageId: ids[5], name: "Unedited history" });
    const other = { ...f, branchId: branch.id };
    const otherCount = count("ce_events", other);
    await patchEngine({ enabled: false });
    await json(`/api/messages/${ids[0]}`, { content: "The initial premise was a mistake." }, "PATCH");
    expect((await memories(f)).items.map(item => item.content)).toEqual(["Keep this manually curated observation."]);
    for (const table of ["ce_events", "ce_beliefs", "ce_goals", "ce_snapshots", "ce_retrievals"]) expect(count(table, f)).toBe(0);
    expect([...repository.analysisStatus(ids).values()].every(item => item.status !== "done" && !item.reflected)).toBe(true);
    expect(count("ce_events", other)).toBe(otherCount);
    expect((await memories(other)).items).toHaveLength(4);
  });

  it("keeps interrupted replies and their unconfirmed user turns ineligible even for explicit backfill or rebuild", async () => {
    const f = await fixture();
    const gate = pause("chat", null);
    const deltaReceived = deferred<void>();
    const sending = track((async () => {
      const response = await request(`/api/chats/${f.chatId}/send`, { branchId: f.branchId, content: "UNCONFIRMED_USER_SECRET" });
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let stream = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        stream += decoder.decode(value, { stream: true });
        if (stream.includes('"type":"delta"')) deltaReceived.resolve();
      }
      expect(stream).toContain('"type":"done"');
      return timeline(f);
    })());
    await deltaReceived.promise;
    const aborted = await json(`/api/chats/${f.chatId}/abort`, {});
    expect(aborted.interrupted).toBe(true);
    gate.released.resolve();
    const rows = await sending;
    expect(rows.at(-1)?.content).toContain(chatReply);
    const assistant = rows.at(-1)!;
    const interruptedRow = db.prepare<[string], { ce_eligible: number }>("SELECT ce_eligible FROM messages WHERE id = ?").get(assistant.id)!;
    expect(interruptedRow.ce_eligible).toBe(0);
    expect(repository.branchMessages(f.chatId, f.branchId)).toEqual([]);
    await analyze(f, { backfill: true });
    const rebuild = await request(`${ce}/chats/${f.chatId}/rebuild`, { branchId: f.branchId, wait: true });
    expect([200, 404]).toContain(rebuild.status);
    await rebuild.text();
    await pipeline.waitForIdle(f.chatId);
    expect(modelCalls("analysis")).toHaveLength(0);
    analysisReply = body => analysis(f.name, "A manually accepted completed observation", body);
    await json(`/api/messages/${assistant.id}`, { content: "Accepted completed observation." }, "PATCH");
    await pipeline.waitForIdle(f.chatId);
    const acceptedRow = db.prepare<[string], { ce_eligible: number }>("SELECT ce_eligible FROM messages WHERE id = ?").get(assistant.id)!;
    expect(acceptedRow.ce_eligible).toBe(1);
    expect(repository.branchMessages(f.chatId, f.branchId).map(row => row.id)).toEqual(rows.map(row => row.id));
    expect(repository.listVisibleMemories(f).map(item => item.content)).toEqual(["A manually accepted completed observation"]);
  });

  it("removes committed knowledge when its accepted assistant is deleted without confirming the orphaned user turn", async () => {
    const f = await fixture();
    analysisReply = body => analysis(f.name, "Deleted observation must disappear", body);
    const rows = await send(f);
    await json(`/api/messages/${rows[1].id}`, undefined, "DELETE");
    expect(repository.branchMessages(f.chatId, f.branchId)).toEqual([]);
    for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_snapshots", "ce_retrievals"]) expect(count(table, f)).toBe(0);
    const before = modelCalls("analysis").length;
    await analyze(f, { backfill: true });
    expect(modelCalls("analysis")).toHaveLength(before);
  });

  it("counts each accepted message's events only once across overlapping analysis batches", async () => {
    // These imports share the app's already-open isolated database.
    const { commitAnalysis } = await import("./apply.js");
    const { normalizeAnalysis } = await import("./analysis.js");
    const f = await fixture();
    seedHistory(f, 2);
    const messages = repository.branchMessages(f.chatId, f.branchId).map((row, index) => ({
      id: row.id, ref: `m${index + 1}`, speaker: row.role === "user" ? "User" : f.name, role: row.role, content: row.content, position: row.sort_order
    }));
    const input: AnalysisInput = {
      characters: [{ id: f.characterId, name: f.name, present: true, subsystems: { ...DEFAULT_CHARACTER_ENGINE_SETTINGS.subsystems }, brief: "", notes: { memories: [], beliefs: [], goals: [] } }],
      messages: messages.slice(0, 2), userName: "User", recent: [], fullSchema: true
    };
    const resolve = { userName: "User", participants: new Map([[f.name.toLowerCase(), f.characterId]]), minImportance: 0.3 };
    const emotion = (source: string, reason: string) => ({ source, reason, intensity: 0.5, deltas: { happiness: 0.2 } });
    commitAnalysis({ chatId: f.chatId, branchId: f.branchId, messages: input.messages,
      analysis: normalizeAnalysis({ characters: [{ name: f.name, perceived: true, emotions: [emotion("m2", "First observation")] }] }, input, resolve),
      analyzedCharacterIds: [f.characterId] });
    input.messages = messages;
    commitAnalysis({ chatId: f.chatId, branchId: f.branchId, messages,
      analysis: normalizeAnalysis({ characters: [{ name: f.name, perceived: true, emotions: [emotion("m4", "Second observation"), emotion("m2", "First observation")] }] }, input, resolve),
      analyzedCharacterIds: [f.characterId] });
    const events = repository.listVisibleEvents(f, { kinds: ["emotion"] });
    expect(events).toHaveLength(2);
    expect(events.map(event => event.anchorMessageId)).toEqual([messages[1].id, messages[3].id]);
    expect((await inspect(f)).state.eventCount).toBe(2);
  });

  it("starts reenabled sessions from now but explicitly backfills accepted legacy baseline rows", async () => {
    const f = await fixture();
    await session(f, { enabled: false });
    const ids = seedHistory(f, 2);
    const interrupted = `${f.chatId}:interrupted`;
    db.prepare("INSERT INTO messages (id, chat_id, branch_id, role, content, parent_id, deleted, created_at, sort_order, ce_eligible, token_count) VALUES (?, ?, ?, 'assistant', 'INTERRUPTED_LEGACY_SECRET', ?, 0, ?, 5, 0, 0)").run(interrupted, f.chatId, f.branchId, ids[2], "2026-01-01T00:00:00.000Z");
    await session(f, { enabled: true });
    await analyze(f);
    expect(modelCalls("analysis")).toHaveLength(0);
    analysisReply = body => analysis(f.name, "Accepted historical evidence", body);
    await analyze(f, { backfill: true });
    expect(modelCalls("analysis")).toHaveLength(1);
    expect(JSON.stringify(modelCalls("analysis")[0].body)).not.toContain("INTERRUPTED_LEGACY_SECRET");
    expect([...repository.analysisStatus(ids).values()].map(item => item.status)).toEqual(["done", "done", "done", "done"]);
    expect(repository.analysisStatus([interrupted]).get(interrupted)?.status).not.toBe("done");
    expect(repository.listVisibleMemories(f).flatMap(memory => memory.sourceMessageIds)).not.toContain(interrupted);
  });

  it.each([
    ["invalid JSON", "not JSON at all", 200],
    ["invalid root type", { characters: "not-an-array" }, 200],
    ["provider error", { characters: [] }, 500]
  ] as const)("%s fails closed and permits an explicit successful retry", async (_label, reply, status) => {
    const f = await fixture();
    analysisReply = reply;
    helperStatus = status as number;
    const rows = await send(f);
    const runs = await json(`${ce}/chats/${f.chatId}/runs?branchId=${f.branchId}`, undefined, "GET");
    expect(runs.some((run: Body) => run.kind === "analysis" && run.status === "failed")).toBe(true);
    expect(repository.analysisStatus(rows.map(row => row.id)).get(rows.at(-1)!.id)?.status).toBe("failed");
    for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals"]) expect(count(table, f)).toBe(0);
    helperStatus = 200;
    analysisReply = body => analysis(f.name, "Recovered trustworthy observation", body);
    await analyze(f);
    expect(repository.listVisibleMemories(f).map(item => item.content)).toEqual(["Recovered trustworthy observation"]);
    expect(repository.analysisStatus(rows.map(row => row.id)).get(rows.at(-1)!.id)?.status).toBe("done");
  });

  it.each(["wrong field types", "nonboolean perception"] as const)("drops %s rather than persisting invented state", async kind => {
    const f = await fixture();
    analysisReply = body => {
      const result = analysis(f.name, "INVALID_TYPED_STATE", body);
      if (kind === "nonboolean perception") result.characters[0].perceived = "true";
      else {
        Object.assign(result.characters[0], {
          memories: [{ type: "episodic", content: 42, importance: "0.9", source: ["m2"] }, { type: "semantic", content: "INVALID_TYPED_STATE", importance: 0.9, source: ["m2", "missing-ref"] }],
          emotions: [{ deltas: { happiness: "0.9" }, source: "m2" }],
          relationships: [{ target: "User", deltas: { trust: true }, source: "m2" }],
          beliefs: [{ statement: "INVALID_TYPED_STATE", kind: "invented-enum", source: ["m2"] }],
          goals: [{ title: "INVALID_TYPED_STATE", kind: "intention", horizon: "unknown", source: "m2" }]
        });
      }
      result.story_minutes_elapsed = 0;
      return result;
    };
    await send(f);
    for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals"]) expect(count(table, f)).toBe(0);
  });

  it("uses turn cadence and reflection intervals, retaining provenance and bounded subjective confidence", async () => {
    const f = await fixture();
    await patchEngine({ analysisEveryTurns: 2, reflectionEveryMessages: 4, subsystems: { reflection: true, development: true } });
    analysisReply = body => {
      const result = analysis(f.name, "Ada trusted a second independent observation", body);
      result.characters[0].memories.push({ type: "semantic", content: "The sealed atlas identified a new constellation", importance: 0.7, source: ["m1"] });
      return result;
    };
    reflectionReply = { insights: [{ content: "Independent observations made Ada cautiously hopeful", sources: ["M1", "M2"], confidence: 1, importance: 0.7 }], trait_proposals: [{ trait: "openness", delta: 0.03, reason: "Repeated independent evidence", evidence: ["M1", "M2"] }] };
    await send(f, "First observation");
    expect(modelCalls("analysis")).toHaveLength(0);
    await send(f, "Second observation");
    expect(modelCalls("analysis")).toHaveLength(1);
    expect(refs(modelCalls("analysis")[0].body)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(modelCalls("reflection")).toHaveLength(1);
    const all = repository.listVisibleMemories(f);
    const insight = all.find(memory => memory.type === "reflective")!;
    expect(insight.content).toContain("cautiously hopeful");
    expect(insight.confidence).toBeLessThanOrEqual(0.85);
    expect(new Set(insight.sourceMemoryIds)).toEqual(new Set(all.filter(memory => memory.type !== "reflective").map(memory => memory.id)));
    expect(insight.sourceMessageIds).toHaveLength(2);
    expect((await inspect(f)).developmentEvents.some((event: Body) => event.kind === "trait")).toBe(true);
    const ids = (await timeline(f)).map(row => row.id);
    expect([...repository.analysisStatus(ids).values()].every(item => item.reflected)).toBe(true);
  });

  it("reviews independent development evidence without enabling reflection side effects", async () => {
    const f = await fixture();
    await patchEngine({ analysisEveryTurns: 2, reflectionEveryMessages: 4, subsystems: { memory: true, reflection: false, development: true } });
    const belief = await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/beliefs`, { statement: "User's atlas deserves careful verification", confidence: 0.6 });
    const goal = await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/goals`, { title: "Verify the atlas", priority: 0.5 });
    analysisReply = body => ({
      characters: [{ name: f.name, perceived: true, memories: [
        { type: "episodic", content: "Ada helped User catalogue unfamiliar stars", importance: 0.7, source: [refs(body).at(-1)] },
        { type: "semantic", content: "User shared a new trustworthy atlas", importance: 0.7, source: ["m1"] }
      ] }]
    });
    developmentReply = {
      trait_proposals: [{ trait: "openness", delta: 0.03, reason: "Two independent experiences encouraged curiosity", evidence: ["M1", "M2"] }],
      development_note: "Ada became more willing to examine unfamiliar constellations.",
      insights: [{ content: "FORBIDDEN_DEVELOPMENT_INSIGHT", sources: ["M1", "M2"] }],
      relationship_shifts: [{ target: "User", deltas: { trust: 0.2 }, reason: "FORBIDDEN_DEVELOPMENT_RELATIONSHIP", sources: ["M1", "M2"] }],
      belief_revisions: [{ ref: "B1", confidence_delta: 0.3, new_statement: "FORBIDDEN_DEVELOPMENT_BELIEF", sources: ["M1", "M2"] }],
      new_goals: [{ title: "FORBIDDEN_DEVELOPMENT_GOAL", kind: "intention", horizon: "long", sources: ["M1", "M2"] }],
      unresolved_conflicts: [{ title: "FORBIDDEN_DEVELOPMENT_CONFLICT", sources: ["M1", "M2"] }]
    };
    await send(f, "User shares an independently verified atlas.");
    expect(modelCalls("analysis")).toHaveLength(0);
    await send(f, "User asks Ada to investigate a second unfamiliar constellation.");
    expect(modelCalls("analysis")).toHaveLength(1);
    expect(modelCalls("development")).toHaveLength(1);
    expect(modelCalls("reflection")).toHaveLength(0);
    const inspector = await inspect(f);
    expect(inspector.developmentEvents.filter((event: Body) => event.kind === "trait")).toHaveLength(1);
    expect(inspector.state.development.pressure.openness).toBeGreaterThan(0);
    expect(inspector.state.development.notes.some((note: Body) => note.note === developmentReply.development_note)).toBe(true);
    expect(inspector.reflections).toEqual([]);
    expect(inspector.relationshipHistory).toEqual([]);
    expect(repository.listBeliefs(f)).toEqual([expect.objectContaining({ id: belief.id, statement: "User's atlas deserves careful verification", confidence: 0.6 })]);
    expect(repository.listGoals(f)).toEqual([expect.objectContaining({ id: goal.id, title: "Verify the atlas", priority: 0.5 })]);
    expect(repository.listVisibleMemories(f)).toHaveLength(2);
    expect(repository.listVisibleEvents(f).every(event => event.kind === "trait" || event.kind === "trait_note")).toBe(true);
    const runs = await json(`${ce}/chats/${f.chatId}/runs`, undefined, "GET");
    expect(runs.some((run: Body) => run.kind === "development" && run.status === "done")).toBe(true);
  });

  it("bounds generated character context by the configured token budget without losing trace accounting", async () => {
    const f = await fixture();
    await patchEngine({ contextTokenBudget: 240, retrievalTopK: 20, subsystems: { ...noSubsystems, memory: true } });
    const records = ["Aster amber copper bridge", "Beryl violet silver quarry", "Cedar scarlet iron waterfall", "Dahlia indigo glass orchard", "Elm golden bronze tower", "Fern crimson marble harbor", "Garnet azure crystal forest", "Hazel ochre jade cavern", "Iris cyan pearl mountain", "Juniper vermilion diamond coast", "Kestrel lavender emerald valley", "Laurel umber sapphire desert"];
    for (const [index, record] of records.entries()) await manual(f, `COMET_DETAIL_${index}: ${`${record}. `.repeat(8)}`);
    await send(f, "Recall the comet and telescope details");
    const traces = await json(`${ce}/chats/${f.chatId}/retrievals?branchId=${f.branchId}`, undefined, "GET");
    expect(traces[0].budget).toBe(240);
    expect(traces[0].usedTokens).toBeGreaterThan(0);
    expect(traces[0].usedTokens).toBeLessThanOrEqual(240);
    expect(traces[0].sections.reduce((sum: number, section: Body) => sum + section.tokens, 0)).toBeLessThanOrEqual(240);
    expect(traces[0].skipped.some((item: Body) => item.reason === "budget")).toBe(true);
    expect(traces[0].memories.length).toBeLessThan(12);
    const visibleDetails = String(modelCalls("chat")[0].body.messages[0].content).match(/COMET_DETAIL_/g) || [];
    expect(visibleDetails).toHaveLength(traces[0].memories.length);
  });

  it("drops overflowing private context instead of failing generation or removing the latest user request", async () => {
    const f = await fixture();
    await patchEngine({ enabled: false });
    const draft = "LATEST_USER_REQUEST_MUST_SURVIVE";
    const baseline = await json(`/api/chats/${f.chatId}/context/preview`, { draft, branchId: f.branchId });
    await json(`/api/chats/${f.chatId}/context`, { branchId: f.branchId, config: {
      contextWindowSize: Math.max(1024, baseline.inputTokens + 64 + 16), maxOutputTokens: 64
    } }, "PATCH");
    const records = ["amber copper bridge", "violet silver quarry", "scarlet iron waterfall", "indigo glass orchard", "golden bronze tower", "crimson marble harbor", "azure crystal forest", "ochre jade cavern", "cyan pearl mountain", "vermilion diamond coast"];
    for (const [index, record] of records.entries()) await manual(f, `OVERFLOW_PRIVATE_NOTE_${index}: ${`${record}. `.repeat(15)}`);
    await patchEngine({ enabled: true, contextTokenBudget: 4000, retrievalTopK: 20 });
    const rows = await send(f, draft);
    expect(rows.at(-1)?.content).toBe(chatReply);
    const messages = modelCalls("chat")[0].body.messages as Body[];
    expect(messages.some(message => message.role === "user" && message.content === draft)).toBe(true);
    expect(JSON.stringify(messages)).not.toContain("OVERFLOW_PRIVATE_NOTE_");
    const traces = await json(`${ce}/chats/${f.chatId}/retrievals?branchId=${f.branchId}`, undefined, "GET");
    expect(traces[0].usedTokens).toBe(0);
    expect(traces[0].memories).toEqual([]);
    expect(repository.listVisibleMemories(f).every(memory => memory.recallCount === 0)).toBe(true);
  });

  it.each(["edit", "delete-message", "reset", "disable-session", "disable-global", "delete-branch", "delete-chat", "delete-character", "manual-state", "profile"] as const)("discards a deferred helper result after %s", async mutation => {
    const f = await fixture();
    const gate = pause("analysis", analysis(f.name, "STALE_PENDING_HELPER_RESULT"));
    await send(f, "Pending observation", false);
    await gate.entered.promise;
    const rows = await timeline(f);
    if (mutation === "edit") await json(`/api/messages/${rows[0].id}`, { content: "Corrected observation" }, "PATCH");
    else if (mutation === "delete-message") await json(`/api/messages/${rows[1].id}`, undefined, "DELETE");
    else if (mutation === "reset") await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/reset`, { subsystem: "memory", branchId: f.branchId });
    else if (mutation === "disable-session") { await session(f, { enabled: false }); await session(f, { enabled: true }); }
    else if (mutation === "disable-global") { await patchEngine({ enabled: false }); await patchEngine({ enabled: true }); }
    else if (mutation === "delete-branch") {
      const branch = await json(`/api/chats/${f.chatId}/fork`, { parentMessageId: rows[0].id, name: "Survivor" });
      expect(branch.id).not.toBe(f.branchId);
      await json(`/api/chats/${f.chatId}/branches/${f.branchId}`, undefined, "DELETE");
    } else if (mutation === "delete-chat") await json(`/api/chats/${f.chatId}`, undefined, "DELETE");
    else if (mutation === "delete-character") await json(`/api/characters/${f.characterId}`, undefined, "DELETE");
    else if (mutation === "manual-state") await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/state`, { branchId: f.branchId, emotions: { happiness: 0.15 } });
    else await json(`${ce}/characters/${f.characterId}/profile`, { inertia: 0.9 }, "PATCH");
    gate.released.resolve();
    await pipeline.waitForIdle(f.chatId);
    if (mutation === "disable-session" || mutation === "disable-global") {
      const before = modelCalls("analysis").length;
      await analyze(f);
      expect(modelCalls("analysis")).toHaveLength(before);
      expect(pipeline.pendingMessages(f.chatId, f.branchId)).toEqual([]);
      await analyze(f, { backfill: true });
      expect(modelCalls("analysis")).toHaveLength(before + 1);
    }
    expect(db.prepare("SELECT id FROM ce_memories WHERE chat_id = ? AND content LIKE '%STALE_PENDING_HELPER_RESULT%'").all(f.chatId)).toEqual([]);
    expect(db.prepare("SELECT id FROM ce_events WHERE chat_id = ? AND reason LIKE '%STALE_PENDING_HELPER_RESULT%'").all(f.chatId)).toEqual([]);
    expect(db.prepare("SELECT id FROM ce_beliefs WHERE chat_id = ? AND statement LIKE '%STALE_PENDING_HELPER_RESULT%'").all(f.chatId)).toEqual([]);
    expect(db.prepare("SELECT id FROM ce_goals WHERE chat_id = ? AND title LIKE '%STALE_PENDING_HELPER_RESULT%'").all(f.chatId)).toEqual([]);
    if (mutation === "manual-state") expect((await inspect(f)).state.emotions.values.happiness).toBeCloseTo(0.15);
    if (mutation === "delete-chat" || mutation === "delete-branch") {
      for (const table of ["ce_events", "ce_memories", "ce_runs", "ce_analysis_log", "ce_retrievals"]) expect(count(table, f)).toBe(0);
    }
  });

  it("does not write deferred reflection after resetting the underlying memories", async () => {
    const f = await fixture();
    await patchEngine({ reflectionEveryMessages: 2, subsystems: { reflection: true } });
    analysisReply = body => {
      const result = analysis(f.name, "Ada found a fossilized star chart", body);
      result.characters[0].memories.push({ type: "semantic", content: "The archive named the comet's first observer", importance: 0.7, source: ["m1"] });
      return result;
    };
    const gate = pause("reflection", { insights: [{ content: "STALE_REFLECTION_RESULT", sources: ["M1", "M2"] }], new_goals: [{ title: "STALE_REFLECTION_GOAL", kind: "intention", horizon: "short", sources: ["M1", "M2"] }] });
    await send(f, "Compare the two archive records", false);
    await gate.entered.promise;
    await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/reset`, { subsystem: "memory", branchId: f.branchId });
    gate.released.resolve();
    await pipeline.waitForIdle(f.chatId);
    expect(repository.listVisibleMemories(f)).toEqual([]);
    expect(repository.listGoals(f).some(goal => goal.title.includes("STALE_REFLECTION"))).toBe(false);
  });
  it("drains cancelled local helper inference before dispatching a new foreground generation", async () => {
    const f = await fixture();
    const gate = pause("analysis", analysis(f.name, "STALE_BACKGROUND_BEFORE_FOREGROUND"));
    await send(f, "First accepted observation", false);
    await gate.entered.promise;
    const foreground = track(send(f, "A new foreground question"));
    await vi.waitFor(() => {
      expect(db.prepare("SELECT id FROM messages WHERE chat_id = ? AND role = 'user' AND content = ?").get(f.chatId, "A new foreground question")).toBeDefined();
    }, { timeout: 1000, interval: 1 });
    expect(modelCalls("chat")).toHaveLength(1);
    gate.released.resolve();
    await foreground;
    expect(modelCalls("chat")).toHaveLength(2);
    expect(modelCalls("chat").every(call => call.heldHelpers === 0)).toBe(true);
    expect(repository.listVisibleMemories(f).some(memory => memory.content.includes("STALE_BACKGROUND"))).toBe(false);
  });


  it("merges settled memories with source links, then discards deferred consolidation after reset", async () => {
    const f = await fixture();
    await json("/api/settings", { ragModel: "" }, "PATCH");
    await patchEngine({ memoryCapacity: 40 });
    const ids = seedHistory(f, 40);
    repository.markAnalyzed(f.chatId, f.branchId, ids, "done");
    for (let i = 0; i < 35; i++) seedMemory(f, `Ada measured the ancient comet orbit at observatory station ${i}`, ids[i], i + 1);
    consolidationReply = { merged: [{ group: "C1", content: "Ada compared five observatory measurements of the ancient comet orbit" }] };
    await analyze(f);
    const merged = repository.listVisibleMemories(f).find(memory => memory.origin === "consolidation")!;
    expect(merged.sourceMemoryIds).toHaveLength(5);
    expect(merged.sourceMessageIds.length).toBeGreaterThan(1);
    expect(repository.listVisibleMemories(f, ["consolidated"]).filter(memory => memory.consolidatedInto === merged.id)).toHaveLength(5);
    for (let i = 35; i < 40; i++) seedMemory(f, `Ada measured the ancient comet orbit at observatory station ${i}`, ids[i], i + 1);
    const gate = pause("consolidation", { merged: [{ group: "C1", content: "STALE_CONSOLIDATION_RESULT" }] });
    const running = track(analyze(f));
    await gate.entered.promise;
    await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/reset`, { subsystem: "memory", branchId: f.branchId });
    gate.released.resolve();
    await running;
    await pipeline.waitForIdle(f.chatId);
    expect(repository.listVisibleMemories(f, ["active", "archived", "consolidated", "contested"])).toEqual([]);
  });

  it("persists manual state and freezes against later helper changes, with independently removable notes", async () => {
    const f = await fixture();
    await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/state`, {
      emotions: { happiness: 0.25 }, relationship: { target: "user", name: "User", values: { trust: 0.4 } }
    });
    await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/frozen`, { keys: ["emotion.happiness", "relationship.user.trust"] }, "PUT");
    analysisReply = body => analysis(f.name, "New information cannot change frozen parameters", body);
    await send(f);
    const state = await inspect(f);
    expect(state.frozen).toEqual(["emotion.happiness", "relationship.user.trust"]);
    expect(state.state.emotions.values.happiness).toBeCloseTo(0.25);
    expect(state.state.relationships.find((relationship: Body) => relationship.target === "user").effective.trust).toBeCloseTo(0.4);
    await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/frozen`, { keys: [] }, "PUT");
    const memory = await manual(f, "A removable manual note");
    await json(`${ce}/memories/${memory.id}`, undefined, "DELETE");
    expect(repository.getMemory(memory.id)).toBeNull();
    const belief = await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/beliefs`, { statement: "A removable manual belief" });
    const goal = await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/goals`, { title: "A removable manual goal" });
    await json(`${ce}/beliefs/${belief.id}`, undefined, "DELETE");
    await json(`${ce}/goals/${goal.id}`, undefined, "DELETE");
    expect(repository.listBeliefs(f).some(item => item.id === belief.id)).toBe(false);
    expect(repository.listGoals(f).some(item => item.id === goal.id)).toBe(false);
    expect((await inspect(f)).frozen).toEqual([]);
  });

  it("persists manual inspector edits, nested settings and valid snapshots across a fresh process", async () => {
    const f = await fixture();
    await patchEngine({ weights: { semantic: 0.77 }, subsystems: { goals: false }, contextTokenBudget: 333 });
    await patchEngine({ weights: { lexical: 0.22 }, subsystems: { beliefs: false } });
    const settings = getSettings().characterEngine;
    expect(settings.weights).toMatchObject({ semantic: 0.77, lexical: 0.22 });
    expect(settings.subsystems).toMatchObject({ goals: false, beliefs: false, memory: true });
    expect(settings.contextTokenBudget).toBe(333);
    const memory = await manual(f, "A durable manual observation");
    await json(`${ce}/memories/${memory.id}`, { content: "A corrected durable manual observation", pinned: false, importance: 0.9 }, "PATCH");
    const belief = await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/beliefs`, { statement: "The chart is authentic", confidence: 0.8 });
    await json(`${ce}/beliefs/${belief.id}`, { truth: "false", confidence: 0.4 }, "PATCH");
    const goal = await json(`${ce}/chats/${f.chatId}/characters/${f.characterId}/goals`, { title: "Verify the chart" });
    await json(`${ce}/goals/${goal.id}`, { status: "blocked", priority: 0.9 }, "PATCH");
    const ids = seedHistory(f, 25);
    for (let i = 0; i < 30; i++) repository.insertEvent(f, { kind: "emotion", payload: { deltas: { curiosity: 0.03 }, intensity: 0.3 }, anchorMessageId: ids[i], position: i + 1, idempotencyKey: `snapshot:${i}` });
    const before = await inspect(f);
    expect(repository.getSnapshot(f)).not.toBeNull();
    expect((await inspect(f)).state.computedFrom).toBe("snapshot");
    await pipeline.waitForIdle();
    const script = `
      const { db } = await import(${JSON.stringify(new URL("../../db.ts", import.meta.url).href)});
      const { getSettings } = await import(${JSON.stringify(new URL("../chat/routeHelpers.ts", import.meta.url).href)});
      const { inspector } = await import(${JSON.stringify(new URL("./service.ts", import.meta.url).href)});
      const { getMemory } = await import(${JSON.stringify(new URL("./repository.ts", import.meta.url).href)});
      try {
        const settings = getSettings();
        const state = inspector(${JSON.stringify(f.chatId)}, ${JSON.stringify(f.branchId)}, ${JSON.stringify(f.characterId)}, settings);
        console.log("CE_RESTART=" + JSON.stringify({ settings: settings.characterEngine, state, memory: getMemory(${JSON.stringify(memory.id)}) }));
      } finally { db.close(); }
    `;
    const { stdout } = await execute(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { env: { ...process.env, SLV_DATA_DIR: folder }, timeout: 10_000 });
    const restarted = JSON.parse(stdout.split("\n").find(line => line.startsWith("CE_RESTART="))!.slice("CE_RESTART=".length));
    expect(restarted.settings).toEqual(settings);
    expect(restarted.memory).toMatchObject({ content: "A corrected durable manual observation", pinned: false, importance: 0.9 });
    expect(restarted.state.beliefs[0]).toMatchObject({ confidence: 0.4, truth: "false" });
    expect(restarted.state.goals[0]).toMatchObject({ status: "blocked", priority: 0.9 });
    expect(restarted.state.state.computedFrom).toBe("snapshot");
    expect(restarted.state.state.emotions).toEqual(before.state.emotions);
    expect(restarted.state.state.eventCount).toBe(before.state.eventCount);
    await json(`/api/characters/${f.characterId}`, undefined, "DELETE");
    for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_snapshots"]) expect(count(table, f, true)).toBe(0);
    expect(db.prepare("SELECT 1 FROM ce_profiles WHERE character_id = ?").get(f.characterId)).toBeUndefined();
    await json(`/api/chats/${f.chatId}`, undefined, "DELETE");
    for (const table of ["ce_memories", "ce_events", "ce_beliefs", "ce_goals", "ce_snapshots", "ce_analysis_log", "ce_runs", "ce_retrievals", "ce_sessions"]) {
      const row = db.prepare<[string], { n: number }>(`SELECT count(*) AS n FROM ${table} WHERE chat_id = ?`).get(f.chatId)!;
      expect(row.n).toBe(0);
    }
  }, 15_000);

  it("upgrades old schema rows without losing provenance and repeats migrations safely", async () => {
    const { applySchema, applySchemaIndexes } = await import("../../db/schema.js");
    const { applyMigrations } = await import("../../db/migrations.js");
    const legacy = new Database(":memory:");
    try {
      applySchema(legacy);
      legacy.exec("ALTER TABLE messages DROP COLUMN ce_eligible; ALTER TABLE messages DROP COLUMN ce_participants; ALTER TABLE ce_memories DROP COLUMN contradicts_json");
      legacy.prepare("INSERT INTO messages (id, chat_id, branch_id, role, content, token_count, deleted, created_at) VALUES ('old-reply', 'old-chat', 'old-branch', 'assistant', 'Retained old reply', 0, 0, '2020-01-01')").run();
      legacy.prepare("INSERT INTO ce_memories (id, chat_id, branch_id, character_id, type, content, content_hash, source_message_ids_json, anchor_message_id, created_at, updated_at) VALUES ('old-memory', 'old-chat', 'old-branch', 'old-char', 'episodic', 'Retained old memory', 'hash', '[\"old-reply\"]', 'old-reply', '2020-01-01', '2020-01-01')").run();
      legacy.prepare("INSERT INTO ce_runs (id, chat_id, branch_id, kind, status, started_at) VALUES ('interrupted-run', 'old-chat', 'old-branch', 'analysis', 'running', '2020-01-01')").run();
      applySchema(legacy);
      applyMigrations(legacy);
      applySchemaIndexes(legacy);
      applyMigrations(legacy);
      expect(legacy.prepare("SELECT content, ce_eligible, ce_participants FROM messages WHERE id = 'old-reply'").get()).toEqual({ content: "Retained old reply", ce_eligible: 1, ce_participants: null });
      expect(legacy.prepare("SELECT content, source_message_ids_json, anchor_message_id, contradicts_json FROM ce_memories WHERE id = 'old-memory'").get()).toEqual({ content: "Retained old memory", source_message_ids_json: '["old-reply"]', anchor_message_id: "old-reply", contradicts_json: "[]" });
      expect(legacy.prepare("SELECT status FROM ce_runs WHERE id = 'interrupted-run'").get()).toEqual({ status: "skipped" });
      const columns = legacy.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string; dflt_value: string }>;
      expect(columns.filter(column => column.name === "ce_eligible")).toEqual([expect.objectContaining({ dflt_value: "1" })]);
    } finally { legacy.close(); }
  });
});
