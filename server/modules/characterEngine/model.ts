import { isLocalhostUrl } from "../../db.js";
import { getProviderRow } from "../../services/providerStore.js";
import { normalizeProviderType } from "../../services/providerApi.js";
import { unifiedGenerateText, type UnifiedProviderRow, type UnifiedResponseFormat } from "../../services/unifiedGeneration.js";
import type { CharacterEngineSettings } from "../../../src/shared/types/characterEngine.js";
import { acquireHelperSlot } from "./lifecycle.js";

/*
 * The `character_state` model role. It follows the app's helper-model routing:
 * its own provider/model, then the compression model, then the active model.
 * Full Local Mode and per-provider local-only flags are enforced here.
 */

interface ProviderRecord extends UnifiedProviderRow {
  full_local_only: number;
}

export interface ResolvedModel {
  provider: ProviderRecord;
  modelId: string;
}

export function resolveCharacterStateModel(settings: Record<string, unknown>): ResolvedModel | null {
  const pick = (providerKey: string, modelKey: string) => {
    const providerId = String(settings[providerKey] || "").trim();
    if (!providerId) return null;
    const model = String(settings[modelKey] || "").trim()
      || (providerId === String(settings.activeProviderId || "") ? String(settings.activeModel || "").trim() : "");
    return model ? { providerId, model } : null;
  };
  const choice = pick("characterStateProviderId", "characterStateModel")
    ?? pick("compressProviderId", "compressModel")
    ?? pick("activeProviderId", "activeModel");
  if (!choice) return null;
  const provider = getProviderRow<ProviderRecord>(choice.providerId);
  if (!provider) return null;
  if ((settings.fullLocalMode === true || provider.full_local_only) && !isLocalhostUrl(provider.base_url)) return null;
  return { provider, modelId: choice.model };
}

/** Extract the first JSON object from a model reply (code fences, prose and think tags tolerated). */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  if (typeof text !== "string" || text.length > 200_000) return null;
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  // Balance braces outside strings, rather than swallowing trailing prose or a
  // second object. JSON parsing remains the authority on the resulting value.
  const start = cleaned.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const char = cleaned[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) {
      try {
        const value: unknown = JSON.parse(cleaned.slice(start, i + 1));
        return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}


export interface WorkValidity { signal?: AbortSignal; isCurrent?: () => boolean; metrics?: Record<string, number> }

export function assertCurrent(work: WorkValidity): void {
  if (work.signal?.aborted || work.isCurrent?.() === false) throw new DOMException("Character engine work was superseded", "AbortError");
}


export class HelperModelUnavailable extends Error {}

/** One structured helper call. Returns parsed JSON or throws; never touches state. */
export async function callHelperJson(params: {
  settings: Record<string, unknown>;
  engine: CharacterEngineSettings;
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  isCurrent?: () => boolean;
  metrics?: Record<string, number>;
}): Promise<Record<string, unknown>> {
  assertCurrent(params);
  const resolved = resolveCharacterStateModel(params.settings);
  if (!resolved) throw new HelperModelUnavailable("No character_state model is configured");
  const controller = new AbortController();
  const local = isLocalhostUrl(resolved.provider.base_url);
  let started = false;
  const onAbort = () => {
    // Disconnecting HTTP does not prove a local backend stopped using its GPU.
    // Drain in-flight local inference before releasing the shared lane.
    if (!local || !started) controller.abort(new DOMException("Character engine request cancelled", "AbortError"));
  };
  params.signal?.addEventListener("abort", onAbort, { once: true });
  const timeout = Number.isFinite(params.timeoutMs) ? Math.max(1, params.timeoutMs as number) : 120000;
  const timer = setTimeout(() => controller.abort(new DOMException("Character engine helper timed out", "TimeoutError")), timeout);
  let release: (() => void) | undefined;
  try {
    release = await acquireHelperSlot(controller.signal);
    assertCurrent(params);
    controller.signal.throwIfAborted();
    // Promise.withResolvers is unavailable in the supported Node 20 runtime.
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
    });
    const openAi = normalizeProviderType(resolved.provider.provider_type) === "openai";
    const responseFormat: UnifiedResponseFormat | undefined = openAi
      ? { type: "json_schema", json_schema: { name: params.schemaName, strict: false, schema: params.schema } }
      : undefined;
    started = true;
    if (params.metrics) params.metrics.helperCalls = (params.metrics.helperCalls ?? 0) + 1;
    const result = await Promise.race([unifiedGenerateText({
      provider: resolved.provider,
      modelId: resolved.modelId,
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.user }
      ],
      samplerConfig: { temperature: params.engine.analysisTemperature, maxTokens: params.maxTokens ?? params.engine.analysisMaxTokens },
      apiParamPolicy: params.settings.apiParamPolicy,
      signal: controller.signal,
      responseFormat,
      allowUnstructuredFallback: true
    }), cancelled]);
    assertCurrent(params);
    controller.signal.throwIfAborted();
    const parsed = parseJsonObject(result.content) ?? parseJsonObject(result.reasoning);
    if (!parsed) throw new Error("Helper model returned no valid JSON");
    const required = Array.isArray(params.schema.required) ? params.schema.required : [];
    const properties = params.schema.properties && typeof params.schema.properties === "object" ? params.schema.properties as Record<string, unknown> : {};
    for (const [key, definition] of Object.entries(properties)) {
      const value = parsed[key];
      if (value === undefined) {
        if (required.includes(key)) throw new Error(`Helper JSON is missing ${key}`);
        continue;
      }
      const type = definition && typeof definition === "object" ? (definition as Record<string, unknown>).type : undefined;
      const valid = type === "array" ? Array.isArray(value)
        : type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
        : type === "number" ? typeof value === "number" && Number.isFinite(value)
        : type === "string" ? typeof value === "string"
        : type === "boolean" ? typeof value === "boolean" : true;
      if (!valid) throw new Error(`Helper JSON has invalid ${key}`);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
    release?.();
    params.signal?.removeEventListener("abort", onAbort);
  }
}
