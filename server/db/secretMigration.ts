import type Database from "better-sqlite3";
import { transformSettingsSecrets } from "../services/secretFields.js";
import { encryptSecret, isEncryptedSecret } from "../services/secretVault.js";

const encryptIfPlain = (value: string) => (isEncryptedSecret(value) ? null : encryptSecret(value));

/**
 * Idempotently encrypts credentials that older versions stored as plaintext:
 * provider API keys and proxy URLs, TTS/STT keys, MCP server env text and
 * custom adapter header values. Already-encrypted values are left untouched,
 * so repeated boots are no-ops.
 */
export function encryptStoredSecrets(db: Database.Database) {
  const providers = db.prepare("SELECT * FROM providers").all() as Array<{ id: string; api_key_cipher: string | null; proxy_url?: string | null }>;
  const pendingProviders = providers
    .map((row) => ({
      id: row.id,
      apiKey: row.api_key_cipher && !isEncryptedSecret(row.api_key_cipher) ? encryptSecret(row.api_key_cipher) : null,
      proxyUrl: row.proxy_url && !isEncryptedSecret(row.proxy_url) ? encryptSecret(row.proxy_url) : null
    }))
    .filter((row) => row.apiKey || row.proxyUrl);

  const settingsRow = db.prepare("SELECT payload FROM settings WHERE id = 1").get() as { payload: string } | undefined;
  let settings: Record<string, unknown> | null = null;
  if (settingsRow) {
    try {
      const parsed = JSON.parse(settingsRow.payload) as unknown;
      settings = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
      settings = null;
    }
  }
  const settingsChanged = settings ? transformSettingsSecrets(settings, encryptIfPlain) : false;
  if (pendingProviders.length === 0 && !settingsChanged) return;

  db.transaction(() => {
    for (const row of pendingProviders) {
      if (row.apiKey) db.prepare("UPDATE providers SET api_key_cipher = ? WHERE id = ?").run(row.apiKey, row.id);
      if (row.proxyUrl) db.prepare("UPDATE providers SET proxy_url = ? WHERE id = ?").run(row.proxyUrl, row.id);
    }
    if (settings && settingsChanged) {
      db.prepare("UPDATE settings SET payload = ? WHERE id = 1").run(JSON.stringify(settings));
    }
  })();
}
