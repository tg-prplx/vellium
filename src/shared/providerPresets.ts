export type ProviderPreset = {
  key: string;
  label: string;
  description: string;
  baseUrl: string;
  defaultId: string;
  defaultName: string;
  apiKeyHint: string;
  localOnly: boolean;
  providerType: "openai" | "koboldcpp";
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    key: "openai",
    label: "OpenAI",
    description: "Official OpenAI API",
    baseUrl: "https://api.openai.com/v1",
    defaultId: "openai",
    defaultName: "OpenAI",
    apiKeyHint: "sk-...",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "lm_studio",
    label: "LM Studio",
    description: "Local OpenAI-compatible server",
    baseUrl: "http://localhost:1234/v1",
    defaultId: "lm-studio",
    defaultName: "LM Studio (Local)",
    apiKeyHint: "any string",
    localOnly: true,
    providerType: "openai"
  },
  {
    key: "ollama",
    label: "Ollama",
    description: "Ollama OpenAI-compatible endpoint",
    baseUrl: "http://localhost:11434/v1",
    defaultId: "ollama",
    defaultName: "Ollama (Local)",
    apiKeyHint: "ollama",
    localOnly: true,
    providerType: "openai"
  },
  {
    key: "koboldcpp",
    label: "KoboldCpp",
    description: "Native KoboldCpp API with memory + phrase banning",
    baseUrl: "http://localhost:5001",
    defaultId: "koboldcpp",
    defaultName: "KoboldCpp",
    apiKeyHint: "optional",
    localOnly: false,
    providerType: "koboldcpp"
  },
  {
    key: "openrouter",
    label: "OpenRouter",
    description: "OpenRouter unified API",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultId: "openrouter",
    defaultName: "OpenRouter",
    apiKeyHint: "sk-or-v1-...",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "requesty",
    label: "Requesty",
    description: "Requesty unified API",
    baseUrl: "https://router.requesty.ai/v1",
    defaultId: "requesty",
    defaultName: "Requesty",
    apiKeyHint: "rqsty-...",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "demonroute",
    label: "Demon Route",
    description: "Demon Route OpenAI-compatible API",
    baseUrl: "https://api.demonroute.com/v1",
    defaultId: "demonroute",
    defaultName: "Demon Route",
    apiKeyHint: "Demon Route API key",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "cheaperinference",
    label: "Cheaper Inference",
    description: "Cheaper Inference OpenAI-compatible API",
    baseUrl: "https://api.cheaperinference.com/v1",
    defaultId: "cheaperinference",
    defaultName: "Cheaper Inference",
    apiKeyHint: "ci_live_...",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "cheapaimodel",
    label: "cheapaimodel",
    description: "cheapaimodel OpenAI-compatible API",
    baseUrl: "https://api.cheapaimodel.ai/v1",
    defaultId: "cheapaimodel",
    defaultName: "cheapaimodel",
    apiKeyHint: "sk-...",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "a2agent",
    label: "A2Agent",
    description: "A2Agent OpenAI-compatible API gateway",
    baseUrl: "https://api.a2agent.me/v1",
    defaultId: "a2agent",
    defaultName: "A2Agent",
    apiKeyHint: "A2Agent API key",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "api-route",
    label: "API Route",
    description: "API Route OpenAI-compatible API",
    baseUrl: "https://global.api-route.com/v1",
    defaultId: "api-route",
    defaultName: "API Route",
    apiKeyHint: "API Route API key",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "uberllm",
    label: "UberLLM",
    description: "UberLLM OpenAI-compatible API",
    baseUrl: "https://api.uberllm.dev/v1",
    defaultId: "uberllm",
    defaultName: "UberLLM",
    apiKeyHint: "ull_...",
    localOnly: false,
    providerType: "openai"
  },
  {
      key: "synap",
      label: "Synap",
      description: "Synap402 OpenAI-compatible API for open models",
      baseUrl: "https://synap402.com/v1",
      defaultId: "synap",
      defaultName: "Synap",
      apiKeyHint: "sk-pool-...",
      localOnly: false,
      providerType: "openai"
    },
    {
      key: "openllm",
      label: "OpenLLM",
      description: "OpenLLM OpenAI-compatible API",
      baseUrl: "https://www.openllm.sh/v1",
      defaultId: "openllm",
      defaultName: "OpenLLM",
      apiKeyHint: "sk-llm-...",
      localOnly: false,
      providerType: "openai"
    },
    {
      key: "worldrouter",
      label: "WorldRouter",
      description: "WorldRouter OpenAI-compatible API",
      baseUrl: "https://inference-api.worldrouter.ai/v1",
      defaultId: "worldrouter",
      defaultName: "WorldRouter",
      apiKeyHint: "sk-...",
      localOnly: false,
      providerType: "openai"
    },
  {
    key: "opencode-go",
    label: "OpenCode Go",
    description: "OpenCode Go subscription for open models",
    baseUrl: "https://opencode.ai/inference/go/v1",
    defaultId: "opencode-go",
    defaultName: "OpenCode Go",
    apiKeyHint: "OpenCode API key",
    localOnly: false,
    providerType: "openai"
  },
  {
    key: "custom",
    label: "Custom",
    description: "Any OpenAI-compatible provider",
    baseUrl: "http://localhost:8080/v1",
    defaultId: "custom-provider",
    defaultName: "Custom Provider",
    apiKeyHint: "your key",
    localOnly: false,
    providerType: "openai"
  }
];
