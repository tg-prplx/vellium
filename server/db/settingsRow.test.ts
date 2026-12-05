import Database from "better-sqlite3";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "./defaultSettings.js";
import { ensureDefaultSettingsRow } from "./settingsRow.js";

describe("ensureDefaultSettingsRow", () => {
  let dir = "";
  let db: Database.Database;
  const payload = () => (db.prepare("SELECT payload FROM settings WHERE id = 1").get() as { payload: string }).payload;
  const recoveryFiles = () => readdirSync(dir).filter((name) => name.startsWith("settings-recovery-"));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vellium-settings-row-"));
    db = new Database(":memory:");
    db.exec("CREATE TABLE settings (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
    try { chmodSync(dir, 0o700); } catch { /* already writable */ }
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates defaults on first boot", () => {
    ensureDefaultSettingsRow(db, dir);
    expect(JSON.parse(payload())).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps a valid payload and its custom fields", () => {
    db.prepare("INSERT INTO settings VALUES (1, ?)").run(JSON.stringify({ theme: "dark", mcpServers: [{ id: "a", env: "vlt1:x" }], onboardingCompleted: false, pureChatSystemPrompt: "x" }));
    ensureDefaultSettingsRow(db, dir);
    expect(JSON.parse(payload())).toMatchObject({ theme: "dark", mcpServers: [{ id: "a", env: "vlt1:x" }], onboardingCompleted: false });
    expect(recoveryFiles()).toEqual([]);
  });

  it.each([
    ["truncated JSON", "{\"theme\":\"dark\",\"mcpServers\":[{\"env\":\"GITHUB_TOKEN=ghp_x\""],
    ["a JSON array", "[1,2,3]"],
    ["JSON null", "null"]
  ])("preserves %s in an owner-only recovery file before resetting", (_label, raw) => {
    db.prepare("INSERT INTO settings VALUES (1, ?)").run(raw);
    ensureDefaultSettingsRow(db, dir);
    const [file] = recoveryFiles();
    expect(file).toMatch(/^settings-recovery-\d{8}-\d{6}Z\.json$/);
    expect(readFileSync(join(dir, file), "utf8")).toBe(raw);
    if (process.platform !== "win32") expect(statSync(join(dir, file)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(payload())).toEqual({ ...DEFAULT_SETTINGS, onboardingCompleted: true });
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("leaves an unreadable payload untouched when it cannot be preserved", () => {
    const raw = "{not json";
    db.prepare("INSERT INTO settings VALUES (1, ?)").run(raw);
    chmodSync(dir, 0o500);
    ensureDefaultSettingsRow(db, dir);
    expect(payload()).toBe(raw);
  });
});
