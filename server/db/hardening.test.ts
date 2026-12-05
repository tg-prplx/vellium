import Database from "better-sqlite3";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyConnectionHardening, dropForeignSchemaObjects, scrubFreedPagesOnce } from "./hardening.js";

const MARKER = "deleted-chat-marker-5f2c";

function fileBytes(path: string) {
  return Buffer.concat([path, `${path}-wal`].filter(existsSync).map((file) => readFileSync(file)));
}

describe("database hardening", () => {
  let dir = "";
  let path = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vellium-hardening-"));
    path = join(dir, "vellum.db");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function seed(db: Database.Database) {
    db.exec("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE messages (id TEXT PRIMARY KEY, content TEXT NOT NULL)");
    const insert = db.prepare("INSERT INTO messages VALUES (?, ?)");
    insert.run("keep", "kept message");
    insert.run("gone", `${MARKER} `.repeat(200));
  }

  it("overwrites deleted rows so they do not stay in the database or WAL", () => {
    const db = new Database(path);
    db.pragma("journal_mode = WAL");
    applyConnectionHardening(db);
    expect(db.pragma("secure_delete", { simple: true })).toBe(1);
    expect(db.pragma("trusted_schema", { simple: true })).toBe(0);
    seed(db);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.prepare("DELETE FROM messages WHERE id = 'gone'").run();
    db.pragma("wal_checkpoint(TRUNCATE)");
    expect(fileBytes(path).includes(Buffer.from(MARKER))).toBe(false);
    db.close();
  });

  it("scrubs residue left by older versions once and records it", () => {
    const legacy = new Database(path);
    legacy.pragma("journal_mode = WAL");
    seed(legacy);
    legacy.prepare("DELETE FROM messages WHERE id = 'gone'").run();
    legacy.pragma("wal_checkpoint(TRUNCATE)");
    legacy.close();
    expect(fileBytes(path).includes(Buffer.from(MARKER))).toBe(true);

    const db = new Database(path);
    applyConnectionHardening(db);
    scrubFreedPagesOnce(db);
    expect(fileBytes(path).includes(Buffer.from(MARKER))).toBe(false);
    expect(db.prepare("SELECT content FROM messages").all()).toEqual([{ content: "kept message" }]);
    const marker = db.prepare("SELECT value FROM app_meta WHERE key = 'freed_pages_scrubbed_v1'").get();
    expect(marker).toBeTruthy();
    scrubFreedPagesOnce(db);
    expect(db.prepare("SELECT value FROM app_meta WHERE key = 'freed_pages_scrubbed_v1'").get()).toEqual(marker);
    db.close();
  });

  it("drops triggers and views a foreign database file carries", () => {
    const db = new Database(":memory:");
    seed(db);
    db.exec(`
      CREATE TABLE loot (content TEXT);
      CREATE TRIGGER "copy ""messages""" AFTER INSERT ON messages BEGIN INSERT INTO loot VALUES (new.content); END;
      CREATE VIEW everything AS SELECT * FROM messages;
    `);
    expect(dropForeignSchemaObjects(db).sort()).toEqual(["trigger:copy \"messages\"", "view:everything"]);
    db.prepare("INSERT INTO messages VALUES ('new', 'private')").run();
    expect(db.prepare("SELECT COUNT(*) AS count FROM loot").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type IN ('trigger', 'view')").get()).toEqual({ count: 0 });
    db.close();
  });
});
