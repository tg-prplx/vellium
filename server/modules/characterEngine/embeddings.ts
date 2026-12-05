import { db, now } from "../../db.js";
import { decodeVector, embedTexts, encodeVector, modelKey, resolveEmbeddingProvider } from "../../services/rag.js";

/*
 * Memory vectors reuse the RAG embedding provider. Vectors are cached by
 * content hash + model, so forked branches, consolidation inputs and repeated
 * retrievals never re-embed identical text. Decoded vectors stay in a bounded
 * in-process cache to keep long sessions cheap.
 */

export interface MemoryVector { vector: Float32Array; norm: number }

const EMBED_TIMEOUT_MS = 15000;
const MAX_DECODED = 20000;
const decoded = new Map<string, MemoryVector>();
const queryCache = new Map<string, MemoryVector>();

function remember(key: string, value: MemoryVector) {
  if (decoded.size >= MAX_DECODED) decoded.delete(decoded.keys().next().value as string);
  decoded.set(key, value);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("embedding timeout")), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

export function embeddingModelKey(settings: Record<string, unknown>): string | null {
  const target = resolveEmbeddingProvider(settings);
  return target ? modelKey(target.provider.id, target.model) : null;
}

/** Load cached vectors and embed only the missing hashes (batched). */
export async function ensureVectors(items: Array<{ hash: string; text: string }>, settings: Record<string, unknown>): Promise<Map<string, MemoryVector>> {
  const out = new Map<string, MemoryVector>();
  const target = resolveEmbeddingProvider(settings);
  if (!target || items.length === 0) return out;
  const key = modelKey(target.provider.id, target.model);
  const pending: Array<{ hash: string; text: string }> = [];
  const lookup: string[] = [];
  for (const item of items) {
    const cached = decoded.get(`${key}|${item.hash}`);
    if (cached) out.set(item.hash, cached);
    else lookup.push(item.hash);
  }
  for (let i = 0; i < lookup.length; i += 400) {
    const slice = lookup.slice(i, i + 400);
    const rows = db.prepare(`SELECT content_hash, vector_blob, norm FROM ce_embeddings WHERE model_key = ? AND content_hash IN (${slice.map(() => "?").join(",")})`)
      .all(key, ...slice) as Array<{ content_hash: string; vector_blob: Buffer; norm: number }>;
    for (const row of rows) {
      const value = { vector: decodeVector(row.vector_blob), norm: Number(row.norm) || 0 };
      remember(`${key}|${row.content_hash}`, value);
      out.set(row.content_hash, value);
    }
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (!out.has(item.hash) && !seen.has(item.hash)) { pending.push(item); seen.add(item.hash); }
  }
  if (pending.length === 0) return out;
  const vectors = await withTimeout(embedTexts(target.provider, target.model, pending.map((item) => item.text.slice(0, 2000))), EMBED_TIMEOUT_MS);
  const insert = db.prepare("INSERT OR REPLACE INTO ce_embeddings (content_hash, model_key, dim, vector_blob, norm, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const ts = now();
  db.transaction(() => {
    pending.forEach((item, index) => {
      const raw = vectors[index];
      if (!raw) return;
      const encoded = encodeVector(raw);
      insert.run(item.hash, key, raw.length, encoded.blob, encoded.norm, ts);
      const value = { vector: decodeVector(encoded.blob), norm: encoded.norm };
      remember(`${key}|${item.hash}`, value);
      out.set(item.hash, value);
    });
  })();
  return out;
}

export async function embedQuery(text: string, settings: Record<string, unknown>): Promise<MemoryVector | null> {
  const target = resolveEmbeddingProvider(settings);
  const value = String(text || "").trim().slice(0, 2000);
  if (!target || !value) return null;
  const key = `${modelKey(target.provider.id, target.model)}|${value}`;
  const cached = queryCache.get(key);
  if (cached) return cached;
  const [raw] = await withTimeout(embedTexts(target.provider, target.model, [value]), EMBED_TIMEOUT_MS);
  if (!raw) return null;
  const encoded = encodeVector(raw);
  const result = { vector: decodeVector(encoded.blob), norm: encoded.norm };
  if (queryCache.size >= 64) queryCache.delete(queryCache.keys().next().value as string);
  queryCache.set(key, result);
  return result;
}

export function cosine(a: MemoryVector, b: MemoryVector): number {
  if (!a.norm || !b.norm || a.vector.length !== b.vector.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.vector.length; i += 1) dot += a.vector[i] * b.vector[i];
  return dot / (a.norm * b.norm);
}
