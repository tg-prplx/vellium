export interface LongMemoryAdapterOptions {
  store?: string;
  dbPath?: string;
  tenantId?: string;
  userId?: string;
}

export interface LongMemoryAdapter {
  ingest(input: { user_id: string; text: string }): Promise<unknown>;
  recall(input: { text: string; mode?: string }): Promise<unknown>;
  close(): Promise<void>;
}

interface LongMemoryInstance {
  ingest(input: { user_id: string; text: string }): Promise<unknown>;
  recall(input: { text: string; mode?: string }): Promise<unknown>;
  close(): Promise<unknown>;
}

interface LongMemoryModule {
  createMemory?: (options?: Record<string, unknown>) => Promise<LongMemoryInstance>;
  create_memory?: (options?: Record<string, unknown>) => Promise<LongMemoryInstance>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function nonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

export function isLongMemoryEnabled(settings: Record<string, unknown>): boolean {
  const nested = asRecord(settings.longMemory);
  return nested.enabled === true || settings.longMemoryEnabled === true;
}

export function longMemoryConfigFromSettings(settings: Record<string, unknown>): LongMemoryAdapterOptions {
  const nested = asRecord(settings.longMemory);
  return {
    store: nonEmptyString(nested.store, settings.longMemoryStore),
    dbPath: nonEmptyString(nested.db_path, nested.dbPath, settings.longMemoryDbPath),
    tenantId: nonEmptyString(nested.tenant_id, nested.tenantId, settings.longMemoryTenantId),
    userId: nonEmptyString(nested.user_id, nested.userId, settings.longMemoryUserId)
  };
}

export async function createLongMemoryAdapter(options: LongMemoryAdapterOptions = {}): Promise<LongMemoryAdapter> {
  const mod = await import("longmemory") as unknown as LongMemoryModule;
  const createMemory = mod.createMemory ?? mod.create_memory;
  if (typeof createMemory !== "function") {
    throw new Error("The installed longmemory package does not export createMemory.");
  }
  const createOptions: Record<string, unknown> = {};
  if (options.store) createOptions.store = options.store;
  if (options.dbPath) createOptions.db_path = options.dbPath;
  if (options.tenantId) createOptions.tenant_id = options.tenantId;
  if (options.userId) createOptions.user_id = options.userId;
  const instance = Object.keys(createOptions).length > 0
    ? await createMemory(createOptions)
    : await createMemory();
  if (
    !instance
    || typeof instance.ingest !== "function"
    || typeof instance.recall !== "function"
    || typeof instance.close !== "function"
  ) {
    throw new Error("The installed longmemory package returned an invalid memory instance.");
  }
  let closed = false;
  return {
    ingest: (input) => instance.ingest({ user_id: input.user_id, text: input.text }),
    recall: (input) => instance.recall({ text: input.text, mode: input.mode ?? "strict" }),
    close: async () => {
      if (closed) return;
      closed = true;
      await instance.close();
    }
  };
}

export function formatLongMemoryResult(result: unknown): string {
  if (typeof result === "string") return result.trim();
  if (result === null || result === undefined) return "";
  if (Array.isArray(result)) {
    return result.map(formatLongMemoryResult).filter(Boolean).join("\n");
  }
  if (typeof result !== "object") return String(result);
  const record = result as Record<string, unknown>;
  for (const key of ["context", "text", "content", "answer", "memory", "summary", "result", "raw", "canonical", "node"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (value && typeof value === "object") {
      const nested = formatLongMemoryResult(value);
      if (nested) return nested;
    }
  }
  for (const key of ["results", "memories", "items", "matches", "hits", "evidence"]) {
    const value = record[key];
    if (!Array.isArray(value) || value.length === 0) continue;
    const rendered = value.map(formatLongMemoryResult).filter(Boolean).join("\n");
    if (rendered) return rendered;
  }
  return "";
}

export async function retrieveLongMemoryContext(params: {
  settings: Record<string, unknown>;
  queryText: string;
  userId?: string;
}): Promise<{ context: string; result: unknown } | null> {
  if (!isLongMemoryEnabled(params.settings)) return null;
  const queryText = String(params.queryText || "").trim();
  if (!queryText) return null;
  const settingsRecord = asRecord(params.settings.longMemory);
  const config = longMemoryConfigFromSettings(params.settings);
  const adapter = await createLongMemoryAdapter({
    ...config,
    userId: params.userId || config.userId
  });
  try {
    const mode = nonEmptyString(settingsRecord.mode, params.settings.longMemoryMode);
    const result = await adapter.recall(mode ? { text: queryText, mode } : { text: queryText });
    const context = formatLongMemoryResult(result);
    return context ? { context, result } : null;
  } finally {
    await adapter.close();
  }
}
