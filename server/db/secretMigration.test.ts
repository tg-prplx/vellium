import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

describe("encryptStoredSecrets", () => {
  let root = "";
  let migration: typeof import("./secretMigration.js");
  let vault: typeof import("../services/secretVault.js");

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "vellium-secret-migration-"));
    process.env.SLV_DATA_DIR = root;
    delete process.env.SLV_SECRET_KEY;
    vi.resetModules();
    migration = await import("./secretMigration.js");
    vault = await import("../services/secretVault.js");
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("encrypts legacy plaintext keys once and leaves other settings untouched", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE providers (id TEXT PRIMARY KEY, api_key_cipher TEXT NOT NULL); CREATE TABLE settings (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);");
    db.prepare("INSERT INTO providers VALUES (?, ?), (?, ?), (?, ?)").run("a", "sk-provider", "b", "", "c", vault.encryptSecret("sk-already"));
    db.prepare("INSERT INTO settings VALUES (1, ?)").run(JSON.stringify({ ttsApiKey: "sk-tts", sttApiKey: "", theme: "dark" }));

    migration.encryptStoredSecrets(db);
    const rows = Object.fromEntries((db.prepare("SELECT id, api_key_cipher FROM providers").all() as Array<{ id: string; api_key_cipher: string }>).map((row) => [row.id, row.api_key_cipher]));
    expect(rows.a).toMatch(/^vlt1:/);
    expect(vault.decryptSecret(rows.a)).toBe("sk-provider");
    expect(rows.b).toBe("");
    expect(vault.decryptSecret(rows.c)).toBe("sk-already");
    const settings = JSON.parse((db.prepare("SELECT payload FROM settings").get() as { payload: string }).payload);
    expect(vault.decryptSecret(settings.ttsApiKey)).toBe("sk-tts");
    expect(settings.sttApiKey).toBe("");
    expect(settings.theme).toBe("dark");

    const snapshot = JSON.stringify(db.prepare("SELECT * FROM providers").all()) + JSON.stringify(db.prepare("SELECT * FROM settings").all());
    migration.encryptStoredSecrets(db);
    expect(JSON.stringify(db.prepare("SELECT * FROM providers").all()) + JSON.stringify(db.prepare("SELECT * FROM settings").all())).toBe(snapshot);
  });

  it("encrypts proxy URLs, MCP env and adapter headers stored by older versions", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE providers (id TEXT PRIMARY KEY, api_key_cipher TEXT NOT NULL, proxy_url TEXT); CREATE TABLE settings (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);");
    db.prepare("INSERT INTO providers VALUES (?, ?, ?), (?, ?, ?)").run("p", vault.encryptSecret("sk"), "http://u:pass@proxy", "q", vault.encryptSecret("sk"), null);
    db.prepare("INSERT INTO settings VALUES (1, ?)").run(JSON.stringify({
      mcpServers: [{ id: "a", env: "GITHUB_TOKEN=ghp_plain" }, { id: "b", env: "" }, { id: "c", env: { TOKEN: "obj" } }],
      customEndpointAdapters: [{ id: "x", chat: { path: "/c", headersTemplate: { "X-Api-Key": "hdr-plain" } } }]
    }));

    migration.encryptStoredSecrets(db);
    const providers = Object.fromEntries((db.prepare("SELECT id, proxy_url FROM providers").all() as Array<{ id: string; proxy_url: string | null }>).map((row) => [row.id, row.proxy_url]));
    expect(providers.p).toMatch(/^vlt1:/);
    expect(vault.decryptSecret(providers.p)).toBe("http://u:pass@proxy");
    expect(providers.q).toBeNull();
    const raw = (db.prepare("SELECT payload FROM settings").get() as { payload: string }).payload;
    expect(raw).not.toMatch(/ghp_plain|hdr-plain|"obj"/);
    const settings = JSON.parse(raw);
    expect(vault.decryptSecret(settings.mcpServers[0].env)).toBe("GITHUB_TOKEN=ghp_plain");
    expect(settings.mcpServers[1].env).toBe("");
    expect(vault.decryptSecret(settings.mcpServers[2].env)).toBe("TOKEN=obj");
    expect(vault.decryptSecret(settings.customEndpointAdapters[0].chat.headersTemplate["X-Api-Key"])).toBe("hdr-plain");

    const snapshot = JSON.stringify(db.prepare("SELECT * FROM providers").all()) + raw;
    migration.encryptStoredSecrets(db);
    expect(JSON.stringify(db.prepare("SELECT * FROM providers").all()) + (db.prepare("SELECT payload FROM settings").get() as { payload: string }).payload).toBe(snapshot);
  });
});
