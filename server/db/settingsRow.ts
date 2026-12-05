import type Database from "better-sqlite3";
import { writeFileSync } from "fs";
import { join } from "path";
import { DEFAULT_SETTINGS, migrateDefaultSystemPrompt, migratePureChatSystemPrompt } from "./defaultSettings.js";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function recoveryFileName(date = new Date()) {
  const stamp = date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
  return `settings-recovery-${stamp}.json`;
}

/**
 * Copies an unreadable settings payload next to the database before it is
 * replaced, so nothing the user configured is lost without a trace. The raw
 * text can hold MCP tokens or other credentials, so the file is owner-only.
 */
function preserveUnreadablePayload(recoveryDir: string, raw: string): string | null {
  const path = join(recoveryDir, recoveryFileName());
  try {
    writeFileSync(path, raw, { mode: 0o600, flag: "wx" });
    return path;
  } catch {
    return null;
  }
}

/**
 * Creates the settings row on first boot and upgrades known fields on later
 * boots. A payload that is not a JSON object cannot be merged field by field;
 * it is preserved in a recovery file and the row restarts from defaults
 * (without sending an existing installation back through onboarding).
 */
export function ensureDefaultSettingsRow(db: Database.Database, recoveryDir: string) {
  const existing = db.prepare("SELECT payload FROM settings WHERE id = 1").get() as { payload: string } | undefined;
  if (!existing) {
    db.prepare("INSERT INTO settings (id, payload) VALUES (1, ?)").run(JSON.stringify(DEFAULT_SETTINGS));
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(existing.payload);
  } catch {
    parsed = undefined;
  }

  if (!isPlainObject(parsed)) {
    const raw = String(existing.payload ?? "");
    const savedTo = preserveUnreadablePayload(recoveryDir, raw);
    if (!savedTo) {
      // Never drop data we could not copy elsewhere: leave the row untouched.
      console.error("[settings] The stored settings are unreadable and could not be copied to a recovery file; leaving them untouched.");
      return;
    }
    console.warn(`[settings] The stored settings were unreadable and were reset to defaults. The previous payload was saved to ${savedTo}.`);
    db.prepare("UPDATE settings SET payload = ? WHERE id = 1").run(JSON.stringify({ ...DEFAULT_SETTINGS, onboardingCompleted: true }));
    return;
  }

  let changed = false;
  if (typeof parsed.onboardingCompleted !== "boolean") {
    parsed.onboardingCompleted = true;
    changed = true;
  }
  const migratedSystemPrompt = migrateDefaultSystemPrompt(parsed.defaultSystemPrompt);
  if (migratedSystemPrompt !== parsed.defaultSystemPrompt) {
    parsed.defaultSystemPrompt = migratedSystemPrompt;
    changed = true;
  }
  if (typeof parsed.pureChatSystemPrompt !== "string") {
    parsed.pureChatSystemPrompt = migratePureChatSystemPrompt(parsed);
    changed = true;
  }
  if (changed) {
    db.prepare("UPDATE settings SET payload = ? WHERE id = 1").run(JSON.stringify(parsed));
  }
}
