import { beforeEach, describe, expect, it, vi } from "vitest";
const cache = vi.hoisted(() => ({ rows: new Map<string, { content_hash: string; dim: number; vector_blob: Buffer; norm: number }>() }));
vi.mock("../../db.js", () => ({
  now: () => "now", isLocalhostUrl: () => true,
  db: { prepare: (sql: string) => sql.startsWith("SELECT") ? { all: (key: string, ...hashes: string[]) => hashes.flatMap((hash) => cache.rows.has(key + hash) ? [cache.rows.get(key + hash)] : []) }
    : { run: (hash: string, key: string, dim: number, blob: Buffer, norm: number) => cache.rows.set(key + hash, { content_hash: hash, dim, vector_blob: blob, norm }) }, transaction: (run: () => void) => run }
}));
vi.mock("../../services/rag.js", () => ({
  resolveEmbeddingProvider: (settings: Record<string, unknown>) => settings.model ? { provider: { id: "local", base_url: settings.url ?? "http://localhost:7777", provider_type: "openai", api_key_cipher: "" }, model: settings.model } : null,
  embedTexts: vi.fn(),
  encodeVector: (raw: number[]) => ({ blob: Buffer.from(new Float32Array(raw).buffer), norm: Math.hypot(...raw) }),
  decodeVector: (blob: Buffer) => new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength))
}));
import { embedTexts } from "../../services/rag.js";
import { cosine, embeddingModelKey, embedQuery, ensureVectors } from "./embeddings.js";

beforeEach(() => { cache.rows.clear(); vi.mocked(embedTexts).mockReset(); vi.mocked(embedTexts).mockImplementation(async (_provider, _model, texts) => texts.map(() => [1, 0])); });

describe("embedding cache compatibility", () => {
  it("keys by model, endpoint configuration and dimension, reusing only compatible vectors", async () => {
    const settings = { model: "model-a" };
    await ensureVectors([{ hash: "a", text: "A memory" }], settings, { dimension: 2 });
    const cached = await ensureVectors([{ hash: "a", text: "A memory" }], settings, { dimension: 2 });
    expect(cached.get("a")?.vector.length).toBe(2);
    expect(embedTexts).toHaveBeenCalledTimes(1);
    expect(embeddingModelKey(settings, 2)).not.toBe(embeddingModelKey(settings, 3));
    expect(embeddingModelKey(settings)).not.toBe(embeddingModelKey({ model: "model-b" }));
    expect(embeddingModelKey(settings)).not.toBe(embeddingModelKey({ ...settings, url: "http://localhost:8888" }));
    vi.mocked(embedTexts).mockResolvedValue([[1, 0, 0]]);
    const switched = await ensureVectors([{ hash: "a", text: "A memory" }], settings, { dimension: 3 });
    expect(switched.get("a")?.vector.length).toBe(3);
    expect(embedTexts).toHaveBeenCalledTimes(2);
  });

  it("rejects mixed dimensions, nonfinite and zero vectors without persisting them", async () => {
    for (const [model, vector] of [["bad-dim", [1, 0, 0]], ["bad-nan", [NaN, 1]], ["bad-inf", [Infinity, 1]], ["bad-zero", [0, 0]]] as const) {
      vi.mocked(embedTexts).mockResolvedValue([[...vector]]);
      await expect(ensureVectors([{ hash: model, text: "memory" }], { model }, { dimension: 2 })).rejects.toThrow("Incompatible");
    }
    expect(cache.rows.size).toBe(0);
    const a = { vector: new Float32Array([1, 0]), norm: 1 };
    expect(cosine(a, { vector: new Float32Array([1, 0, 0]), norm: 1 })).toBe(0);
    expect(cosine(a, { vector: new Float32Array([Infinity, 0]), norm: Infinity })).toBe(0);
  });

  it("bounds new embeddings and honors query/model cache separation", async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ hash: `batch-${i}`, text: `Memory ${i}` }));
    const vectors = await ensureVectors(items, { model: "bounded" }, { maxNew: 5, dimension: 2 });
    expect(vectors.size).toBe(5);
    await embedQuery("a unique query", { model: "query-a" });
    await embedQuery("a unique query", { model: "query-a" });
    await embedQuery("a unique query", { model: "query-b" });
    expect(embedTexts).toHaveBeenCalledTimes(3);
  });

  it("does not cache late results after cancellation or invalidation", async () => {
    let current = true;
    vi.mocked(embedTexts).mockImplementation(async () => { current = false; return [[1, 0]]; });
    await expect(ensureVectors([{ hash: "stale", text: "Stale memory" }], { model: "stale-model" }, { isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
    expect(cache.rows.size).toBe(0);
  });

  it("drains cancelled local embeddings and never writes their stale vectors", async () => {
    let respond!: (vectors: number[][]) => void;
    vi.mocked(embedTexts).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
    const controller = new AbortController();
    const pending = ensureVectors([{ hash: "drain", text: "Memory" }], { model: "local-drain" }, { signal: controller.signal, dimension: 2 });
    let settled = false;
    void pending.then(() => { settled = true; }, () => { settled = true; });
    await vi.waitFor(() => expect(embedTexts).toHaveBeenCalledTimes(1));
    controller.abort();
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(vi.mocked(embedTexts).mock.calls[0][3]?.aborted).toBe(false);
    respond([[1, 0]]);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cache.rows.size).toBe(0);
  });

  it("reports actual cache reuse and embedding batches without extra requests", async () => {
    const metrics: Record<string, number> = {};
    const items = [{ hash: "metrics", text: "A measured memory" }];
    await ensureVectors(items, { model: "metrics-model" }, { dimension: 2, metrics });
    await ensureVectors(items, { model: "metrics-model" }, { dimension: 2, metrics });
    await embedQuery("measured query", { model: "metrics-model" }, { metrics });
    await embedQuery("measured query", { model: "metrics-model" }, { metrics });
    expect(metrics).toMatchObject({ embeddingCacheHits: 2, embeddingCacheMisses: 2, embeddingBatches: 2, embeddingVectors: 2 });
    expect(embedTexts).toHaveBeenCalledTimes(2);
  });
});
