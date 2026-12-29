import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { homedir, tmpdir } from "os";
import { dirname, join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const execFile = vi.hoisted(() => vi.fn((_command: string, _args: string[], _options: unknown, done: (error: Error | null) => void) => done(null)));
vi.mock("child_process", async (original) => ({ ...await original<typeof import("child_process")>(), execFile }));

const KEY = "trace-test-key";
const profile = { id: "trace-engine", name: "Trace Engine (Local)", fullLocalOnly: true, manualModels: [] };

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

describe.sequential("Trace Engine connection", () => {
  const home = mkdtempSync(join(tmpdir(), "slv-trace-engine-"));
  let gateway: Server;
  let app: Server;
  let appUrl = "";
  let gatewayPort = 0;
  let gatewayFile = "";
  let onDevice: Handler;
  let onToken: Handler;
  let db: typeof import("../db.js").db;

  beforeAll(async () => {
    vi.stubEnv("HOME", home);
    vi.stubEnv("APPDATA", home);
    vi.stubEnv("XDG_CONFIG_HOME", home);
    vi.stubEnv("SLV_DATA_DIR", join(home, "data"));
    vi.stubEnv("ELECTRON_SERVE_STATIC", "0");
    vi.resetModules();
    const { createApp } = await import("../app/createApp.js");
    ({ db } = await import("../db.js"));
    app = createServer(createApp());
    appUrl = `http://127.0.0.1:${await listen(app)}/api/providers`;
    gateway = createServer((req, res) => (req.url === "/oauth/token" ? onToken : onDevice)(req, res));
    gatewayPort = await listen(gateway);
    gatewayFile = process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support", "TraceEngine", "gateway.json")
      : join(home, "TraceEngine", "gateway.json");
    mkdirSync(dirname(gatewayFile), { recursive: true });
  }, 30_000);

  beforeEach(() => {
    execFile.mockClear();
    db.prepare("DELETE FROM providers WHERE id = ?").run(profile.id);
    writeFileSync(gatewayFile, JSON.stringify({ port: gatewayPort }));
    onDevice = (_req, res) => reply(res, 200, { device_code: "device-secret", user_code: "ABCD-EFGH", expires_in: 60, interval: 1 });
    onToken = (_req, res) => reply(res, 200, { access_token: KEY, base_url: `http://127.0.0.1:${gatewayPort}/v1` });
  });

  afterAll(async () => {
    for (const server of [app, gateway]) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    db.close();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  const send = (path: string, body: unknown, signal?: AbortSignal) => fetch(`${appUrl}/trace-engine/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal
  });
  const begin = async () => await (await send("begin", {})).json() as { connectionId: string; userCode: string };
  const savedRow = () => db.prepare("SELECT base_url FROM providers WHERE id = ?").get(profile.id);

  it("saves the approved address and key without returning either secret", async () => {
    let polls = 0;
    const approve = onToken;
    onToken = (req, res) => polls++ ? approve(req, res) : reply(res, 400, { error: "authorization_pending" });

    const started = await begin();
    expect(started).toEqual({ connectionId: expect.any(String), userCode: "ABCD-EFGH" });
    const response = await send("finish", { connectionId: started.connectionId, profile });
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({ id: profile.id, baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, providerType: "openai", fullLocalOnly: true });
    expect(text).not.toContain(KEY);
    const { getProviderRow } = await import("./providerStore.js");
    expect(getProviderRow<{ api_key_cipher: string }>(profile.id)?.api_key_cipher).toBe(KEY);
  });

  it.each([
    ["an address on another computer", 200, { access_token: KEY, base_url: "http://192.0.2.1/v1" }, "invalid response"],
    ["a denied request", 400, { error: "access_denied" }, "denied"]
  ])("saves nothing for %s", async (_name, status, body, message) => {
    onToken = (_req, res) => reply(res, status, body);
    const response = await send("finish", { connectionId: (await begin()).connectionId, profile });
    expect(response.status).toBe(400);
    expect((await response.json() as { error: string }).error).toContain(message);
    expect(savedRow()).toBeUndefined();
  });

  it("does not follow a redirect with the device code", async () => {
    let redirected = false;
    const other = createServer((_req, res) => { redirected = true; reply(res, 200, {}); });
    const otherPort = await listen(other);
    onToken = (_req, res) => { res.writeHead(307, { Location: `http://127.0.0.1:${otherPort}/` }); res.end(); };
    const response = await send("finish", { connectionId: (await begin()).connectionId, profile });
    expect(response.status).toBe(400);
    expect(redirected).toBe(false);
    other.close();
  });

  it("stops asking and saves nothing when cancelled while waiting for approval", async () => {
    const { connectionId } = await begin();
    const cancel = new AbortController();
    const gatewayClosed = new Promise<void>((resolve) => {
      onToken = (_req, res) => { res.on("close", resolve); cancel.abort(); };
    });
    await expect(send("finish", { connectionId, profile }, cancel.signal)).rejects.toThrow();
    await gatewayClosed;
    expect(savedRow()).toBeUndefined();
  });

  it("can be cancelled before the code arrives", async () => {
    const cancel = new AbortController();
    const gatewayClosed = new Promise<void>((resolve) => {
      onDevice = (_req, res) => { res.on("close", resolve); cancel.abort(); };
    });
    await expect(send("begin", {}, cancel.signal)).rejects.toThrow();
    await gatewayClosed;
  });

  it("opens Trace Engine when it is not running, then says how to get it", async () => {
    rmSync(gatewayFile);
    execFile.mockImplementationOnce((_command, _args, _options, done) => done(new Error("no handler")));
    const response = await send("begin", {});
    expect(response.status).toBe(400);
    expect((await response.json() as { error: string }).error).toContain("https://www.yourtraceapp.com/engine/");
    expect(execFile.mock.calls[0]?.[1].join(" ")).toContain("traceengine://connect");
  });
});
