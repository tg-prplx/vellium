import { describe, expect, it } from "vitest";
import { PROVIDER_PRESETS } from "./providerPresets";

describe("provider presets", () => {
  it("includes API Route as an optional remote OpenAI-compatible profile", () => {
    const preset = PROVIDER_PRESETS.find((entry) => entry.key === "api-route");
    expect(preset).toMatchObject({
      label: "API Route",
      baseUrl: "https://global.api-route.com/v1",
      defaultId: "api-route",
      localOnly: false,
      providerType: "openai"
    });
    expect(PROVIDER_PRESETS.filter((entry) => entry.defaultId === "api-route")).toHaveLength(1);
    expect(PROVIDER_PRESETS[0].key).toBe("openai");
  });

  it("includes the optional A2Agent OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "a2agent",
      label: "A2Agent",
      description: "A2Agent OpenAI-compatible API gateway",
      baseUrl: "https://api.a2agent.me/v1",
      defaultId: "a2agent",
      defaultName: "A2Agent",
      apiKeyHint: "A2Agent API key",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional Requesty OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "requesty",
      label: "Requesty",
      description: "Requesty unified API",
      baseUrl: "https://router.requesty.ai/v1",
      defaultId: "requesty",
      defaultName: "Requesty",
      apiKeyHint: "rqsty-...",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional Demon Route OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "demonroute",
      label: "Demon Route",
      description: "Demon Route OpenAI-compatible API",
      baseUrl: "https://api.demonroute.com/v1",
      defaultId: "demonroute",
      defaultName: "Demon Route",
      apiKeyHint: "Demon Route API key",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional Cheaper Inference OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "cheaperinference",
      label: "Cheaper Inference",
      description: "Cheaper Inference OpenAI-compatible API",
      baseUrl: "https://api.cheaperinference.com/v1",
      defaultId: "cheaperinference",
      defaultName: "Cheaper Inference",
      apiKeyHint: "ci_live_...",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional cheapaimodel OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "cheapaimodel",
      label: "cheapaimodel",
      description: "cheapaimodel OpenAI-compatible API",
      baseUrl: "https://api.cheapaimodel.ai/v1",
      defaultId: "cheapaimodel",
      defaultName: "cheapaimodel",
      apiKeyHint: "sk-...",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional UberLLM OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "uberllm",
      label: "UberLLM",
      description: "UberLLM OpenAI-compatible API",
      baseUrl: "https://api.uberllm.dev/v1",
      defaultId: "uberllm",
      defaultName: "UberLLM",
      apiKeyHint: "ull_...",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional Synap OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "synap",
      label: "Synap",
      description: "Synap402 OpenAI-compatible API for open models",
      baseUrl: "https://synap402.com/v1",
      defaultId: "synap",
      defaultName: "Synap",
      apiKeyHint: "sk-pool-...",
      localOnly: false,
      providerType: "openai"
    });
    expect(PROVIDER_PRESETS.filter((entry) => entry.defaultId === "synap")).toHaveLength(1);
  });

  it("includes the optional OpenCode Go OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "opencode-go",
      label: "OpenCode Go",
      description: "OpenCode Go subscription for open models",
      baseUrl: "https://opencode.ai/inference/go/v1",
      defaultId: "opencode-go",
      defaultName: "OpenCode Go",
      apiKeyHint: "OpenCode API key",
      localOnly: false,
      providerType: "openai"
    });
    expect(PROVIDER_PRESETS[PROVIDER_PRESETS.length - 1].key).toBe("custom");
  });

  it("includes the optional OpenLLM OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "openllm",
      label: "OpenLLM",
      description: "OpenLLM OpenAI-compatible API",
      baseUrl: "https://www.openllm.sh/v1",
      defaultId: "openllm",
      defaultName: "OpenLLM",
      apiKeyHint: "sk-llm-...",
      localOnly: false,
      providerType: "openai"
    });
  });

  it("includes the optional Atlara OpenAI-compatible profile", () => {
    expect(PROVIDER_PRESETS).toContainEqual({
      key: "atlara",
      label: "Atlara",
      description: "Atlara OpenAI-compatible API",
      baseUrl: "https://api.atlara.ai/v1",
      defaultId: "atlara",
      defaultName: "Atlara",
      apiKeyHint: "Atlara API key",
      localOnly: false,
      providerType: "openai"
    });
    expect(PROVIDER_PRESETS.filter((entry) => entry.defaultId === "atlara")).toHaveLength(1);
  });
});
