import { describe, expect, it } from "vitest";
import {
  createLongMemoryAdapter,
  formatLongMemoryResult,
  isLongMemoryEnabled,
  longMemoryConfigFromSettings,
  retrieveLongMemoryContext
} from "./longMemory.js";

describe("optional LongMemory provider", () => {
  it("stays disabled by default without loading the optional package", async () => {
    expect(isLongMemoryEnabled({})).toBe(false);
    expect(await retrieveLongMemoryContext({ settings: {}, queryText: "What language?" })).toBeNull();
  });

  it("ingests and recalls through the installed longmemory package", async () => {
    const adapter = await createLongMemoryAdapter();
    try {
      await adapter.ingest({ user_id: "alice", text: "I prefer TypeScript" });
      const result = await adapter.recall({ text: "What language?", mode: "strict" });
      expect(result).toBeDefined();
      expect(result).not.toBeNull();
      expect(formatLongMemoryResult(result)).toContain("TypeScript");
    } finally {
      await adapter.close();
    }
  });

  it("normalizes explicit opt-in and persistent SQLite options", () => {
    const settings = {
      longMemory: {
        enabled: true,
        store: "sqlite",
        db_path: "./longmemory.db",
        tenant_id: "acme",
        user_id: "alice"
      }
    };
    expect(isLongMemoryEnabled(settings)).toBe(true);
    expect(longMemoryConfigFromSettings(settings)).toEqual({
      store: "sqlite",
      dbPath: "./longmemory.db",
      tenantId: "acme",
      userId: "alice"
    });
    expect(longMemoryConfigFromSettings({})).toEqual({
      store: undefined,
      dbPath: undefined,
      tenantId: undefined,
      userId: undefined
    });
  });
});
