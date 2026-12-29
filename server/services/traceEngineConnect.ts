import { execFile } from "child_process";
import { randomUUID } from "crypto";
import { readFile } from "fs/promises";
import { homedir } from "os";
import { join } from "path";
import { setTimeout as delay } from "timers/promises";

// Adapted from Trace Engine's own kit (Apache-2.0):
// https://github.com/YourTraceApps/trace-engine/tree/main/kit
const APP_NAME = "Vellium";
const OPEN_URL = "traceengine://connect";
const DOWNLOAD_URL = "https://www.yourtraceapp.com/engine/";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const START_TIMEOUT_MS = 20_000;
// Trace Engine holds each token request open for up to 10 seconds while the user decides.
const REQUEST_TIMEOUT_MS = 30_000;

interface PendingConnection {
  port: number;
  deviceCode: string;
  intervalMs: number;
  expiresAt: number;
}

// The device code stays here; the renderer only gets the connection ID and the code to show.
const pendingConnections = new Map<string, PendingConnection>();

function stateDirectory(): string {
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "TraceEngine");
  if (process.platform === "win32") return join(process.env.APPDATA || homedir(), "TraceEngine");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "TraceEngine");
}

/** Trace Engine records its port here while it is running. */
async function readPort(): Promise<number | null> {
  try {
    const port = Number(JSON.parse(await readFile(join(stateDirectory(), "gateway.json"), "utf8")).port);
    return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
  } catch {
    return null;
  }
}

function openApp(): Promise<boolean> {
  const [command, args]: [string, string[]] = process.platform === "darwin"
    ? ["open", [OPEN_URL]]
    : process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", OPEN_URL]]
      : ["xdg-open", [OPEN_URL]];
  return new Promise((resolve) => {
    execFile(command, args, { windowsHide: true, timeout: 10_000 }, (error) => resolve(!error));
  });
}

async function findPort(signal: AbortSignal): Promise<number> {
  const running = await readPort();
  if (running) return running;
  signal.throwIfAborted();
  if (await openApp()) {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await delay(500, undefined, { signal });
      const port = await readPort();
      if (port) return port;
    }
  }
  throw new Error(`Trace Engine is not running. Install it from ${DOWNLOAD_URL}, open it, then try again.`);
}

async function postJson(port: number, route: string, payload: Record<string, string>, signal: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      // The device code must not follow a redirect away from this computer.
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    });
  } catch (error) {
    signal.throwIfAborted();
    throw new Error("Could not reach Trace Engine. Check that it is running.", { cause: error });
  }
  const body: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  return {
    status: response.status,
    body: (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  };
}

function describeFailure(body: Record<string, unknown>, fallback: string): string {
  return typeof body.error_description === "string" ? body.error_description : fallback;
}

function isLoopbackUrl(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "http:" && url.hostname === "127.0.0.1";
}

/** Asks Trace Engine on this computer for a key and returns the code it shows the user. */
export async function beginTraceEngineConnection(signal: AbortSignal): Promise<{ connectionId: string; userCode: string }> {
  const port = await findPort(signal);
  const { status, body } = await postJson(port, "/oauth/device_authorization", { client_name: APP_NAME }, signal);
  const expiresIn = Number(body.expires_in);
  if (status !== 200 || typeof body.device_code !== "string" || typeof body.user_code !== "string" || !(expiresIn > 0)) {
    throw new Error(describeFailure(body, "Trace Engine refused the request."));
  }
  const now = Date.now();
  for (const [id, pending] of pendingConnections) {
    if (pending.expiresAt <= now) pendingConnections.delete(id);
  }
  const connectionId = randomUUID();
  pendingConnections.set(connectionId, {
    port,
    deviceCode: body.device_code,
    intervalMs: Math.max(1, Number(body.interval) || 1) * 1000,
    expiresAt: now + expiresIn * 1000
  });
  return { connectionId, userCode: body.user_code };
}

/** Resolves once the user approves the request in Trace Engine; rejects if it is denied, expires or is aborted. */
export async function waitForTraceEngineApproval(connectionId: string, signal: AbortSignal): Promise<{ baseUrl: string; apiKey: string }> {
  const pending = pendingConnections.get(connectionId);
  pendingConnections.delete(connectionId);
  if (!pending) throw new Error("This connection request has ended. Please try again.");
  let { intervalMs } = pending;

  while (Date.now() < pending.expiresAt) {
    const { status, body } = await postJson(
      pending.port,
      "/oauth/token",
      { grant_type: DEVICE_GRANT, device_code: pending.deviceCode },
      signal
    );
    if (status === 200) {
      if (typeof body.access_token !== "string" || !body.access_token || !isLoopbackUrl(body.base_url)) {
        throw new Error("Trace Engine sent an invalid response.");
      }
      return { baseUrl: body.base_url, apiKey: body.access_token };
    }
    if (body.error === "authorization_pending") continue;
    if (body.error === "slow_down") {
      intervalMs += 1000;
      await delay(intervalMs, undefined, { signal });
      continue;
    }
    if (body.error === "access_denied") throw new Error("The request was denied in Trace Engine.");
    if (body.error === "expired_token") break;
    throw new Error(describeFailure(body, "Unable to connect to Trace Engine."));
  }
  throw new Error("The request was not approved in time. Please try again.");
}
