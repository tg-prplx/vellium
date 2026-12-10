import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import packageMetadata from "../../package.json";

/**
 * Conversation scope for outbound provider requests. Some gateways route and cache
 * per conversation and want a stable id with every request of one chat/story.
 * The id is a hash, so chat ids never leave the machine.
 */
const scope = new AsyncLocalStorage<string>();
const processSessionKey = randomUUID();

export function withProviderSession<T>(key: string, run: () => T): T {
  return scope.run(key, run);
}

function sessionId(key: string) {
  return createHash("sha256").update(`vellium:${key}`).digest("hex").slice(0, 32);
}

export const VELLIUM_USER_AGENT = `Vellium/${String(packageMetadata.version || "unknown")}`;

/** OpenCode Go rejects chat requests without x-opencode-session and asks clients to name themselves. */
export function isOpenCodeGoUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "opencode.ai" && /^\/inference\/go(\/|$)/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** Adds the headers a gateway requires; values set by the caller always win. */
export function applyProviderIdentityHeaders(url: string, headers: Headers) {
  if (!isOpenCodeGoUrl(url)) return headers;
  if (!headers.has("User-Agent")) headers.set("User-Agent", VELLIUM_USER_AGENT);
  if (!headers.has("x-opencode-session")) headers.set("x-opencode-session", sessionId(scope.getStore() ?? processSessionKey));
  return headers;
}
