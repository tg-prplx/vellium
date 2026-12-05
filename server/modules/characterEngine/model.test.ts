import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHARACTER_ENGINE_SETTINGS } from "../../../src/shared/characterEngineSettings.js";

vi.mock("../../db.js", () => ({ isLocalhostUrl: (url: string) => /^http:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/.test(url) }));
vi.mock("../../services/providerStore.js", () => ({ getProviderRow: vi.fn() }));
vi.mock("../../services/providerApi.js", () => ({ normalizeProviderType: (type: string) => type }));
vi.mock("../../services/unifiedGeneration.js", () => ({ unifiedGenerateText: vi.fn() }));

import { getProviderRow } from "../../services/providerStore.js";
import { unifiedGenerateText } from "../../services/unifiedGeneration.js";
import { callHelperJson, HelperModelUnavailable, parseJsonObject, resolveCharacterStateModel } from "./model.js";

const provider = { id: "local", name: "Local", base_url: "http://127.0.0.1:7777/v1", api_key_cipher: "", provider_type: "openai", full_local_only: 0 };
const params = { settings: { activeProviderId: "local", activeModel: "main" }, engine: { ...DEFAULT_CHARACTER_ENGINE_SETTINGS, enabled: true }, system: "Analyze", user: "Dialogue", schemaName: "analysis", schema: { type: "object" } };

beforeEach(() => {
  vi.mocked(getProviderRow).mockReturnValue(provider);
  vi.mocked(unifiedGenerateText).mockResolvedValue({ content: '{"characters":[]}', reasoning: "", providerType: "openai" });
});
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

describe("helper routing and failures", () => {
  it("routes dedicated, compression and active roles while honoring local restrictions", () => {
    expect(resolveCharacterStateModel({ ...params.settings, characterStateProviderId: "local", characterStateModel: "state", compressProviderId: "local", compressModel: "compress" })?.modelId).toBe("state");
    expect(resolveCharacterStateModel({ ...params.settings, compressProviderId: "local", compressModel: "compress" })?.modelId).toBe("compress");
    expect(resolveCharacterStateModel(params.settings)?.modelId).toBe("main");
    vi.mocked(getProviderRow).mockReturnValue({ ...provider, base_url: "https://example.test/v1" });
    expect(resolveCharacterStateModel({ ...params.settings, fullLocalMode: true })).toBeNull();
    vi.mocked(getProviderRow).mockReturnValue({ ...provider, base_url: "https://example.test/v1", full_local_only: 1 });
    expect(resolveCharacterStateModel(params.settings)).toBeNull();
  });

  it("parses balanced JSON with quoted braces, fences and reasoning, rejecting oversized or invalid objects", async () => {
    expect(parseJsonObject('<think>ignore {bad}</think>```json\n{"text":"a } and \\" brace","nested":{"ok":true}}\n``` trailing {other}')).toEqual({ text: 'a } and " brace', nested: { ok: true } });
    expect(parseJsonObject("[1,2]")).toBeNull();
    expect(parseJsonObject('{"bad":NaN}')).toBeNull();
    expect(parseJsonObject('{"long":"' + "x".repeat(210000) + '"}')).toBeNull();
    vi.mocked(unifiedGenerateText).mockResolvedValue({ content: "", reasoning: 'Answer: {"ok":true}', providerType: "openai" });
    await expect(callHelperJson(params)).resolves.toEqual({ ok: true });
  });

  it("reports unavailable and malformed replies without producing state", async () => {
    vi.mocked(getProviderRow).mockReturnValue(undefined);
    await expect(callHelperJson(params)).rejects.toBeInstanceOf(HelperModelUnavailable);
    vi.mocked(getProviderRow).mockReturnValue(provider);
    vi.mocked(unifiedGenerateText).mockResolvedValue({ content: "not JSON", reasoning: "", providerType: "openai" });
    await expect(callHelperJson(params)).rejects.toThrow("no valid JSON");
    vi.mocked(unifiedGenerateText).mockRejectedValue(new Error("backend unavailable"));
    await expect(callHelperJson(params)).rejects.toThrow("backend unavailable");
  });

  it("rejects already-aborted and stale requests before provider work", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(callHelperJson({ ...params, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    await expect(callHelperJson({ ...params, isCurrent: () => false })).rejects.toMatchObject({ name: "AbortError" });
    expect(unifiedGenerateText).not.toHaveBeenCalled();
  });

  it("times out even a backend promise that ignores its signal", async () => {
    vi.useFakeTimers();
    vi.mocked(unifiedGenerateText).mockImplementation(() => new Promise(() => {}));
    const assertion = expect(callHelperJson({ ...params, timeoutMs: 20 })).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(21);
    await assertion;
  });

  it("discards a late successful helper result when its validity changes", async () => {
    let current = true;
    vi.mocked(unifiedGenerateText).mockImplementation(async () => { current = false; return { content: '{"ok":true}', reasoning: "", providerType: "openai" }; });
    await expect(callHelperJson({ ...params, isCurrent: () => current })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects malformed or missing required root fields before normalization", async () => {
    const schema = { type: "object", properties: { characters: { type: "array" } }, required: ["characters"] };
    vi.mocked(unifiedGenerateText).mockResolvedValue({ content: '{"characters":"not-an-array"}', reasoning: "", providerType: "openai" });
    await expect(callHelperJson({ ...params, schema })).rejects.toThrow("invalid characters");
    vi.mocked(unifiedGenerateText).mockResolvedValue({ content: "{}", reasoning: "", providerType: "openai" });
    await expect(callHelperJson({ ...params, schema })).rejects.toThrow("missing characters");
  });

  it("drains cancelled local inference before releasing the lane and discards its result", async () => {
    let respond!: (result: { content: string; reasoning: string; providerType: "openai" }) => void;
    vi.mocked(unifiedGenerateText).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
    const controller = new AbortController();
    const first = callHelperJson({ ...params, signal: controller.signal });
    let settled = false;
    void first.then(() => { settled = true; }, () => { settled = true; });
    await vi.waitFor(() => expect(unifiedGenerateText).toHaveBeenCalledTimes(1));
    controller.abort();
    const next = callHelperJson(params);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(vi.mocked(unifiedGenerateText).mock.calls[0][0].signal?.aborted).toBe(false);
    expect(unifiedGenerateText).toHaveBeenCalledTimes(1);
    respond({ content: '{"stale":true}', reasoning: "", providerType: "openai" });
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(next).resolves.toEqual({ characters: [] });
  });

  it("cancels a queued helper promptly without releasing a still-active local lane", async () => {
    let respond!: (result: { content: string; reasoning: string; providerType: "openai" }) => void;
    vi.mocked(unifiedGenerateText).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
    const first = callHelperJson(params);
    await vi.waitFor(() => expect(unifiedGenerateText).toHaveBeenCalledTimes(1));
    const controller = new AbortController();
    const queued = callHelperJson({ ...params, signal: controller.signal });
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: "AbortError" });
    expect(unifiedGenerateText).toHaveBeenCalledTimes(1);
    respond({ content: '{"done":true}', reasoning: "", providerType: "openai" });
    await expect(first).resolves.toEqual({ done: true });
  });

  it("counts logical helper calls but not cancelled queued work as HTTP attempts", async () => {
    const metrics: Record<string, number> = {};
    await callHelperJson({ ...params, metrics });
    expect(metrics.helperCalls).toBe(1);
    const controller = new AbortController();
    controller.abort();
    await expect(callHelperJson({ ...params, signal: controller.signal, metrics })).rejects.toMatchObject({ name: "AbortError" });
    expect(metrics.helperCalls).toBe(1);
  });
});
