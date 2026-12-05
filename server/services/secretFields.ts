import { maskApiKey } from "../db/utils.js";
import { decryptSecret, encryptSecret, isEncryptedSecret } from "./secretVault.js";

/**
 * Credentials that live inside larger stored values: MCP server `env` text,
 * custom endpoint adapter `headersTemplate` values and provider proxy URLs.
 *
 * Storage: encrypted at rest with the vault (whole env text, each header
 * value, the whole proxy URL). Responses: secret-looking parts are masked.
 * Updates: the renderer echoes masked values back, so a value equal to the
 * mask of what is stored for the same slot keeps the stored secret. A client
 * can never submit ciphertext of its own: that could smuggle another stored
 * secret into a field that is sent to a host of the client's choice.
 */

type UnknownRecord = Record<string, unknown>;

const SENSITIVE_NAME_TOKENS = new Set([
  "AUTH", "AUTHORIZATION", "BEARER", "COOKIE", "CREDENTIAL", "CREDENTIALS", "DSN", "KEY", "APIKEY",
  "PASS", "PASSPHRASE", "PASSWD", "PASSWORD", "PAT", "PRIVATE", "SECRET", "SESSION", "SIGNATURE", "TOKEN"
]);
const SENSITIVE_NAME_SUFFIXES = ["APIKEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD"];
export const ADAPTER_ENDPOINT_KEYS = ["models", "voices", "test", "chat", "tts"] as const;
const MAX_HEADER_VALUE_CHARS = 500;

/** Whether a header or environment variable name usually carries a credential. */
export function isSensitiveSecretName(name: unknown): boolean {
  const tokens = String(name ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  return tokens.some((token) => SENSITIVE_NAME_TOKENS.has(token) || SENSITIVE_NAME_SUFFIXES.some((suffix) => token.endsWith(suffix)));
}

/** `scheme://user:pass@host` → `scheme://user:****@host`; other values are returned unchanged. */
export function maskUrlCredentials(raw: unknown): string {
  const value = String(raw ?? "");
  return value.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#@\s]*)@/i, (_match, scheme: string, userInfo: string) => {
    const separator = userInfo.indexOf(":");
    if (separator < 0) return `${scheme}${userInfo ? maskApiKey(userInfo) : ""}@`;
    return `${scheme}${userInfo.slice(0, separator)}:****@`;
  });
}

/** Plaintext of a client-submitted value; ciphertext from a client is never trusted. */
function clientPlaintext(value: unknown): string {
  const text = String(value ?? "");
  return isEncryptedSecret(text) ? "" : text;
}

/* ------------------------------------------------------------------ */
/* MCP server env                                                      */
/* ------------------------------------------------------------------ */

function envObjectToText(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as UnknownRecord)
      .map(([key, entryValue]) => `${String(key || "").trim()}=${String(entryValue ?? "")}`)
      .filter((line) => !line.startsWith("="))
      .join("\n");
  }
  return String(value ?? "");
}

function splitEnvLine(line: string): [string, string] | null {
  const index = line.indexOf("=");
  return index > 0 ? [line.slice(0, index), line.slice(index + 1)] : null;
}

function maskEnvValue(key: string, value: string): string {
  if (!value) return value;
  if (isSensitiveSecretName(key)) return maskApiKey(value);
  return maskUrlCredentials(value);
}

/** Env text with secret values masked, for responses. */
export function presentMcpEnv(stored: unknown): string {
  return decryptSecret(stored)
    .split(/\r?\n/)
    .map((line) => {
      const entry = splitEnvLine(line);
      return entry ? `${entry[0]}=${maskEnvValue(entry[0].trim(), entry[1])}` : line;
    })
    .join("\n");
}

/** Plaintext env from a client value, restoring masked echoes from the stored env of the same server. */
export function resolveMcpEnv(incoming: unknown, stored: unknown): string {
  const storedCipher = String(stored ?? "");
  if (typeof incoming === "string" && isEncryptedSecret(incoming)) {
    return incoming === storedCipher ? decryptSecret(storedCipher) : "";
  }
  const storedValues = new Map<string, string>();
  for (const line of decryptSecret(storedCipher).split(/\r?\n/)) {
    const entry = splitEnvLine(line);
    if (entry) storedValues.set(entry[0].trim(), entry[1]);
  }
  return envObjectToText(incoming)
    .split(/\r?\n/)
    .map((line) => {
      const entry = splitEnvLine(line);
      if (!entry) return line;
      const key = entry[0].trim();
      const previous = storedValues.get(key);
      if (previous !== undefined && previous !== entry[1] && entry[1] === maskEnvValue(key, previous)) {
        return `${entry[0]}=${previous}`;
      }
      return line;
    })
    .join("\n")
    .trim();
}

export function sealMcpEnv(incoming: unknown, stored: unknown): string {
  return encryptSecret(resolveMcpEnv(incoming, stored));
}

/** Plaintext env for launching a server; stored ciphertext and legacy plaintext both work. */
export function openMcpEnv(stored: unknown): string {
  return decryptSecret(envObjectToText(stored));
}

function serverId(server: unknown): string {
  return server && typeof server === "object" ? String((server as UnknownRecord).id ?? "").trim() : "";
}

function storedServersById(stored: unknown): Map<string, UnknownRecord> {
  const map = new Map<string, UnknownRecord>();
  if (!Array.isArray(stored)) return map;
  for (const server of stored) {
    const id = serverId(server);
    if (id) map.set(id, server as UnknownRecord);
  }
  return map;
}

/** Stored env of the saved server with this id ("" when there is none). */
export function storedMcpEnvFor(storedServers: unknown, id: unknown): string {
  return String(storedServersById(storedServers).get(String(id ?? "").trim())?.env ?? "");
}

export function sealMcpServers(incoming: unknown, stored: unknown): unknown {
  if (!Array.isArray(incoming)) return incoming;
  const previous = storedServersById(stored);
  return incoming.map((server) => {
    if (!server || typeof server !== "object" || Array.isArray(server)) return server;
    const row = server as UnknownRecord;
    return { ...row, env: sealMcpEnv(row.env, previous.get(serverId(row))?.env) };
  });
}

export function presentMcpServers(stored: unknown): unknown {
  if (!Array.isArray(stored)) return stored;
  return stored.map((server) => {
    if (!server || typeof server !== "object" || Array.isArray(server)) return server;
    const row = server as UnknownRecord;
    return { ...row, env: presentMcpEnv(envObjectToText(row.env)) };
  });
}

/* ------------------------------------------------------------------ */
/* Custom endpoint adapter headers                                     */
/* ------------------------------------------------------------------ */

function headerHoldsSecret(name: string, plain: string): boolean {
  if (!isSensitiveSecretName(name)) return false;
  // "Bearer {{apiKey}}" only references the provider key and holds no secret itself.
  return plain.replace(/\{\{[^{}]*\}\}/g, "").replace(/\b(bearer|basic|token)\b/gi, "").trim().length > 0;
}

function presentHeaderValue(name: string, plain: string): string {
  return headerHoldsSecret(name, plain) ? maskApiKey(plain) : plain;
}

function mapAdapterHeaders(adapters: unknown, map: (adapter: UnknownRecord, endpointKey: string, headers: Record<string, string>) => Record<string, string>): unknown {
  if (!Array.isArray(adapters)) return adapters;
  return adapters.map((adapter) => {
    if (!adapter || typeof adapter !== "object" || Array.isArray(adapter)) return adapter;
    const row = { ...(adapter as UnknownRecord) };
    for (const key of ADAPTER_ENDPOINT_KEYS) {
      const endpoint = row[key];
      if (!endpoint || typeof endpoint !== "object" || Array.isArray(endpoint)) continue;
      const headers = (endpoint as UnknownRecord).headersTemplate;
      if (!headers || typeof headers !== "object" || Array.isArray(headers)) continue;
      row[key] = { ...(endpoint as UnknownRecord), headersTemplate: map(row, key, headers as Record<string, string>) };
    }
    return row;
  });
}

function storedHeader(storedAdapters: unknown, adapterId: unknown, endpointKey: string, header: string): string {
  if (!Array.isArray(storedAdapters)) return "";
  const adapter = storedAdapters.find((item) => item && typeof item === "object" && (item as UnknownRecord).id === adapterId) as UnknownRecord | undefined;
  const endpoint = adapter?.[endpointKey] as UnknownRecord | undefined;
  const headers = endpoint?.headersTemplate as Record<string, unknown> | undefined;
  return String(headers?.[header] ?? "");
}

/** Encrypts every header value; masked echoes and unchanged ciphertext keep the stored value. */
export function sealAdapterHeaders(incoming: unknown, stored: unknown): unknown {
  return mapAdapterHeaders(incoming, (adapter, endpointKey, headers) => {
    const out: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers)) {
      const previous = storedHeader(stored, adapter.id, endpointKey, name);
      const text = String(value ?? "");
      if (previous && text === previous) {
        out[name] = previous;
        continue;
      }
      const previousPlain = decryptSecret(previous);
      if (previousPlain && text === presentHeaderValue(name, previousPlain)) {
        out[name] = isEncryptedSecret(previous) ? previous : encryptSecret(previousPlain);
        continue;
      }
      const plain = clientPlaintext(text).trim().slice(0, MAX_HEADER_VALUE_CHARS);
      if (plain) out[name] = encryptSecret(plain);
    }
    return out;
  });
}

export function presentAdapterHeaders(stored: unknown): unknown {
  return mapAdapterHeaders(stored, (_adapter, _endpointKey, headers) => Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, presentHeaderValue(name, decryptSecret(value))])
  ));
}

/** Header values ready for a request (decrypted; legacy plaintext passes through). */
export function openAdapterHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return headers;
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, decryptSecret(value)]));
}

/* ------------------------------------------------------------------ */
/* Provider proxy URL                                                  */
/* ------------------------------------------------------------------ */

export function presentProxyUrl(stored: unknown): string | null {
  const plain = decryptSecret(stored);
  return plain ? maskUrlCredentials(plain) : null;
}

/** Value to store for a provider proxy URL: encrypted, keeping the stored one for a masked echo. */
export function sealProxyUrl(incoming: unknown, stored: unknown): string | null {
  const previous = String(stored ?? "");
  const text = String(incoming ?? "").trim();
  if (!text) return null;
  if (previous && text === previous) return isEncryptedSecret(previous) ? previous : encryptSecret(previous);
  const previousPlain = decryptSecret(previous);
  if (previousPlain && text === maskUrlCredentials(previousPlain)) return encryptSecret(previousPlain);
  const plain = clientPlaintext(text).slice(0, 2048);
  return plain ? encryptSecret(plain) : null;
}

/* ------------------------------------------------------------------ */
/* Walking a stored settings payload                                   */
/* ------------------------------------------------------------------ */

export const ENCRYPTED_SETTINGS_SECRET_KEYS = ["ttsApiKey", "sttApiKey"] as const;

/**
 * Applies `transform` to every stored secret in a settings payload (in place).
 * `transform` returns the replacement, or null to leave the value as it is.
 * Returns whether anything changed. Used by the plaintext migration and by
 * backup restore to re-key secrets.
 */
export function transformSettingsSecrets(settings: UnknownRecord, transform: (value: string) => string | null): boolean {
  let changed = false;
  const apply = (value: unknown): string => {
    const current = String(value ?? "");
    if (!current) return current;
    const next = transform(current);
    if (next === null || next === current) return current;
    changed = true;
    return next;
  };
  for (const key of ENCRYPTED_SETTINGS_SECRET_KEYS) {
    if (typeof settings[key] === "string" && settings[key]) settings[key] = apply(settings[key]);
  }
  if (Array.isArray(settings.mcpServers)) {
    settings.mcpServers = settings.mcpServers.map((server) => {
      if (!server || typeof server !== "object" || Array.isArray(server)) return server;
      const row = server as UnknownRecord;
      // Older payloads may hold env as an object; it is stored as text from now on.
      if (row.env && typeof row.env === "object") changed = true;
      else if (typeof row.env !== "string") return server;
      return { ...row, env: apply(envObjectToText(row.env)) };
    });
  }
  if (Array.isArray(settings.customEndpointAdapters)) {
    settings.customEndpointAdapters = mapAdapterHeaders(settings.customEndpointAdapters, (_adapter, _key, headers) => Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, apply(value)])
    ));
  }
  return changed;
}
