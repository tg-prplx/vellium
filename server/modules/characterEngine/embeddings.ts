import { createHash } from "crypto";
import { db, isLocalhostUrl, now } from "../../db.js";
import { decodeVector, embedTexts, encodeVector, resolveEmbeddingProvider } from "../../services/rag.js";
import { acquireHelperSlot } from "./lifecycle.js";
import { assertCurrent, type WorkValidity } from "./model.js";

export interface MemoryVector { vector: Float32Array; norm: number }
interface VectorOptions extends WorkValidity { dimension?: number; maxNew?: number }

const EMBED_TIMEOUT_MS = 15000;
const MAX_DECODED = 2048;
const decoded = new Map<string, MemoryVector>();
const queryCache = new Map<string, { value: MemoryVector; at: number }>();
const dimensions = new Map<string, number>();

function remember(key: string, value: MemoryVector) {
  if (decoded.size >= MAX_DECODED) decoded.delete(decoded.keys().next().value as string);
  decoded.set(key, value);
}

/** Endpoint/configuration identity is separate from the observed output dimension. */
export function embeddingModelKey(settings: Record<string, unknown>, dimension?: number): string | null {
  const target = resolveEmbeddingProvider(settings);
  if (!target) return null;
  const fingerprint = createHash("sha256").update(JSON.stringify([
    target.provider.id, target.provider.base_url, target.provider.provider_type,
    target.provider.api_key_cipher, target.model, "ce-text-v2:2000"
  ])).digest("hex");
  return `ce:${fingerprint}${dimension === undefined ? "" : `:dim=${dimension}`}`;
}

function validVector(raw: unknown, dimension?: number): raw is number[] {
  return Array.isArray(raw) && raw.length > 0 && raw.length <= 65536
    && (dimension === undefined || raw.length === dimension)
    && raw.every((value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e30)
    && raw.some((value) => value !== 0);
}

async function requestVectors(texts: string[], settings: Record<string, unknown>, work: WorkValidity): Promise<number[][]> {
  assertCurrent(work);
  const target = resolveEmbeddingProvider(settings);
  if (!target) return [];
  const controller = new AbortController();
  const local = isLocalhostUrl(target.provider.base_url);
  let started = false;
  const abort = () => {
    if (!local || !started) controller.abort(new DOMException("Embedding request cancelled", "AbortError"));
  };
  work.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException("Embedding request timed out", "TimeoutError")), EMBED_TIMEOUT_MS);
  let release: (() => void) | undefined;
  try {
    release = await acquireHelperSlot(controller.signal);
    assertCurrent(work);
    controller.signal.throwIfAborted();
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
    });
    started = true;
    if (work.metrics) {
      work.metrics.embeddingBatches = (work.metrics.embeddingBatches ?? 0) + 1;
      work.metrics.embeddingVectors = (work.metrics.embeddingVectors ?? 0) + texts.length;
    }
    const vectors = await Promise.race([embedTexts(target.provider, target.model, texts, controller.signal), cancelled]);
    assertCurrent(work);
    controller.signal.throwIfAborted();
    return vectors;
  } finally {
    release?.();
    clearTimeout(timer);
    work.signal?.removeEventListener("abort", abort);
  }
}

/** Bounded cache lookup and incremental embedding; dimension mismatches are never compared. */
export async function ensureVectors(items: Array<{ hash: string; text: string }>, settings: Record<string, unknown>, options: VectorOptions = {}): Promise<Map<string, MemoryVector>> {
  assertCurrent(options);
  const out = new Map<string, MemoryVector>();
  const baseKey = embeddingModelKey(settings);
  if (!baseKey || !items.length) return out;
  const dimension = options.dimension ?? dimensions.get(baseKey);
  const key = dimension === undefined ? null : `${baseKey}:dim=${dimension}`;
  const unique = [...new Map(items.map((item) => [item.hash, item])).values()];
  if (key) {
    const lookup: string[] = [];
    for (const item of unique) {
      const cached = decoded.get(`${key}|${item.hash}`);
      if (cached) out.set(item.hash, cached);
      else lookup.push(item.hash);
    }
    for (let i = 0; i < lookup.length; i += 400) {
      const slice = lookup.slice(i, i + 400);
      const rows = db.prepare(`SELECT content_hash, dim, vector_blob, norm FROM ce_embeddings WHERE model_key = ? AND content_hash IN (${slice.map(() => "?").join(",")})`)
        .all(key, ...slice) as Array<{ content_hash: string; dim: number; vector_blob: Buffer; norm: number }>;
      for (const row of rows) {
        if (row.dim !== dimension || row.vector_blob.length !== row.dim * 4 || !(row.norm > 0) || !Number.isFinite(row.norm)) continue;
        const vector = decodeVector(row.vector_blob);
        if (!vector.every(Number.isFinite)) continue;
        const value = { vector, norm: row.norm };
        remember(`${key}|${row.content_hash}`, value);
        out.set(row.content_hash, value);
      }
    }
  }
  if (options.metrics) {
    options.metrics.embeddingCacheHits = (options.metrics.embeddingCacheHits ?? 0) + out.size;
    options.metrics.embeddingCacheMisses = (options.metrics.embeddingCacheMisses ?? 0) + unique.length - out.size;
  }
  const maxNew = Number.isFinite(options.maxNew) ? Math.max(0, Math.min(24, Math.floor(options.maxNew as number))) : 24;
  const pending = unique.filter((item) => !out.has(item.hash)).slice(0, maxNew);
  if (!pending.length) return out;
  const vectors = await requestVectors(pending.map((item) => item.text.slice(0, 2000)), settings, options);
  assertCurrent(options);
  if (vectors.length !== pending.length) throw new Error("Embedding response count mismatch");
  const actualDimension = dimension ?? vectors[0]?.length;
  if (!vectors.every((vector) => validVector(vector, actualDimension))) throw new Error("Incompatible embedding dimensions or invalid vector");
  const actualKey = `${baseKey}:dim=${actualDimension}`;
  const insert = db.prepare("INSERT OR REPLACE INTO ce_embeddings (content_hash, model_key, dim, vector_blob, norm, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  db.transaction(() => {
    assertCurrent(options);
    pending.forEach((item, index) => {
      const raw = vectors[index];
      const encoded = encodeVector(raw);
      insert.run(item.hash, actualKey, raw.length, encoded.blob, encoded.norm, now());
      const value = { vector: decodeVector(encoded.blob), norm: encoded.norm };
      remember(`${actualKey}|${item.hash}`, value);
      out.set(item.hash, value);
    });
  })();
  dimensions.set(baseKey, actualDimension as number);
  return out;
}

export async function embedQuery(text: string, settings: Record<string, unknown>, work: WorkValidity = {}): Promise<MemoryVector | null> {
  assertCurrent(work);
  const baseKey = embeddingModelKey(settings);
  const value = text.trim().slice(0, 2000);
  if (!baseKey || !value) return null;
  const key = `${baseKey}:dim=${dimensions.get(baseKey)}|${value}`;
  const cached = queryCache.get(key);
  if (cached && Date.now() - cached.at < 60_000) {
    if (work.metrics) work.metrics.embeddingCacheHits = (work.metrics.embeddingCacheHits ?? 0) + 1;
    return cached.value;
  }
  if (work.metrics) work.metrics.embeddingCacheMisses = (work.metrics.embeddingCacheMisses ?? 0) + 1;
  const [raw] = await requestVectors([value], settings, work);
  assertCurrent(work);
  if (!validVector(raw)) throw new Error("Invalid query embedding");
  const encoded = encodeVector(raw);
  const result = { vector: decodeVector(encoded.blob), norm: encoded.norm };
  dimensions.set(baseKey, raw.length);
  if (queryCache.size >= 64) queryCache.delete(queryCache.keys().next().value as string);
  queryCache.set(`${baseKey}:dim=${raw.length}|${value}`, { value: result, at: Date.now() });
  return result;
}

export function cosine(a: MemoryVector, b: MemoryVector): number {
  if (!(a.norm > 0) || !(b.norm > 0) || !Number.isFinite(a.norm) || !Number.isFinite(b.norm) || a.vector.length !== b.vector.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.vector.length; i += 1) dot += a.vector[i] * b.vector[i];
  const similarity = dot / (a.norm * b.norm);
  return Number.isFinite(similarity) ? Math.max(-1, Math.min(1, similarity)) : 0;
}
