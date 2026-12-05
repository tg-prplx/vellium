import type Database from "better-sqlite3";

const FREED_PAGES_SCRUBBED_KEY = "freed_pages_scrubbed_v1";

/**
 * Per-connection SQLite settings that keep deleted content out of the files.
 *
 * - `secure_delete` overwrites deleted rows and freed pages with zeros, so a
 *   deleted chat does not linger in free pages, the WAL or later backups.
 * - `journal_size_limit = 0` truncates the WAL after each checkpoint reset, so
 *   stale frames of deleted rows do not survive at the end of the WAL file.
 * - `trusted_schema = OFF` stops schema objects (views, triggers, defaults)
 *   from calling SQL functions that are not marked harmless.
 */
export function applyConnectionHardening(db: Database.Database) {
  db.pragma("secure_delete = ON");
  db.pragma("journal_size_limit = 0");
  db.pragma("trusted_schema = OFF");
}

/**
 * `secure_delete` only covers deletions made after it was enabled. Databases
 * written by older versions get one VACUUM to rewrite away pages freed
 * earlier. A failure (for example a full disk) is retried on the next start.
 */
export function scrubFreedPagesOnce(db: Database.Database) {
  try {
    const done = db.prepare("SELECT value FROM app_meta WHERE key = ?").get(FREED_PAGES_SCRUBBED_KEY);
    if (done) return;
    // Deleted rows also leave residue inside pages still in use, so the free
    // page count alone cannot tell whether a rewrite is needed.
    db.exec("VACUUM");
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)").run(FREED_PAGES_SCRUBBED_KEY, new Date().toISOString());
  } catch (error) {
    console.warn(`[db] Could not scrub previously deleted data; will retry on next start: ${error instanceof Error ? error.message : error}`);
  }
}

/** Triggers and views a database file may carry; Vellium's own schema defines none. */
export function dropForeignSchemaObjects(db: Database.Database): string[] {
  const rows = db.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('trigger', 'view')").all() as Array<{ type: string; name: string }>;
  for (const row of rows) {
    const quoted = `"${row.name.replace(/"/g, "\"\"")}"`;
    db.exec(`DROP ${row.type === "view" ? "VIEW" : "TRIGGER"} IF EXISTS ${quoted}`);
  }
  return rows.map((row) => `${row.type}:${row.name}`);
}
