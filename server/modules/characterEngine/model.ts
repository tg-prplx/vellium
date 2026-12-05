import { isLocalhostUrl } from "../../db.js";
import { getProviderRow } from "../../services/providerStore.js";
import { normalizeProviderType } from "../../services/providerApi.js";
import { unifiedGenerateText, type UnifiedProviderRow, type UnifiedResponseFormat } from "../../services/unifiedGeneration.js";
import type { CharacterEngineSettings } from "../../../src/shared/types/characterEngine.js";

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
  const cleaned = String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(cleaned.slice(start, end + 1));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

let active = 0;
const waiters: Array<() => void> = [];

/** Bound concurrent helper requests so a local model is never flooded. */
async function withSlot<T>(limit: number, run: () => Promise<T>): Promise<T> {
  while (active >= Math.max(1, limit)) await new Promise<void>((resolve) => waiters.push(resolve));
  active += 1;
  try {
    return await run();
  } finally {
    active -= 1;
    waiters.shift()?.();
  }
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
}): Promise<Record<string, unknown>> {
  const resolved = resolveCharacterStateModel(params.settings);
  if (!resolved) throw new HelperModelUnavailable("No character_state model is configured");
  return withSlot(params.engine.maxConcurrentAnalyses, async () => {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 120000);
    try {
      const openAi = normalizeProviderType(resolved.provider.provider_type) === "openai";
      const responseFormat: UnifiedResponseFormat | undefined = openAi
        ? { type: "json_schema", json_schema: { name: params.schemaName, strict: false, schema: params.schema } }
        : undefined;
      const result = await unifiedGenerateText({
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
      });
      const parsed = parseJsonObject(result.content) ?? parseJsonObject(result.reasoning);
      if (!parsed) throw new Error("Helper model returned no valid JSON");
      return parsed;
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
    }
  });
}
