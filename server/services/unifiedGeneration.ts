import { generationUsage, promptCachePayload } from "./promptCache.js";
import { splitThinkContent } from "../modules/chat/reasoning.js";
import { buildKoboldSamplerConfig, buildOpenAiSamplingPayload, normalizeApiParamPolicy } from "./apiParamPolicy.js";
import { completeCustomAdapter } from "./customProviderAdapters.js";
import { fetchProviderResponse } from "./providerHttp.js";
import { withProviderSession } from "./providerSession.js";
import { fetchChatStream } from "../modules/chat/streamRequest.js";
import { readOpenAiTextStream } from "./openAiTextStream.js";
import { buildKoboldGenerateBody, extractKoboldGeneratedText, normalizeProviderType, requestKoboldGenerate } from "./providerApi.js";

export interface UnifiedProviderRow {
  id: string;
  name: string;
  base_url: string;
  api_key_cipher: string;
  provider_type: string | null;
  adapter_id?: string | null;
}

export interface UnifiedResponseFormat {
  type: "json_schema";
  json_schema: {name:string;strict?:boolean;schema:Record<string,unknown>};
}

export interface UnifiedGenerateMessage {
  role: string;
  content: unknown;
}

const KOBOLD_TAGS = {
  systemOpen: "{{[SYSTEM]}}",
  systemClose: "{{[SYSTEM_END]}}",
  inputOpen: "{{[INPUT]}}",
  inputClose: "{{[INPUT_END]}}",
  outputOpen: "{{[OUTPUT]}}",
  outputClose: "{{[OUTPUT_END]}}"
};

function normalizeOpenAiBaseUrl(raw: string): string {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/\/v1$/i.test(trimmed)) return trimmed;
  return `${trimmed}/v1`;
}

function providerSupportsDeveloperRole(provider: UnifiedProviderRow) {
  return /(^https?:\/\/)?([a-z0-9-]+\.)*openai\.com(\/|$)/i.test(String(provider.base_url || "").trim());
}

function normalizeOpenAiMessageRole(role: string, provider: UnifiedProviderRow) {
  if (role === "developer" && !providerSupportsDeveloperRole(provider)) {
    return "system";
  }
  return role;
}

function flattenContentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const row = item as { type?: unknown; text?: unknown };
    if (row.type === "text") parts.push(String(row.text ?? ""));
    if (row.type === "image_url") parts.push("[Image attachment]");
  }
  return parts.join("\n").trim();
}

function normalizeAssistantContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const row = item as { type?: unknown; text?: unknown };
        return row.type === "text" ? String(row.text ?? "") : "";
      })
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  if (content === null || content === undefined) return "";
  return String(content);
}

function flattenReasoningValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => flattenReasoningValue(item))
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  if (!value || typeof value !== "object") return "";
  const row = value as Record<string, unknown>;
  if (typeof row.text === "string") return row.text;
  if (typeof row.content === "string") return row.content;
  if (typeof row.summary === "string") return row.summary;
  return [
    row.reasoning,
    row.reasoning_content,
    row.reasoning_text,
    row.reasoningText,
    row.thinking,
    row.thinking_content,
    row.thinking_text,
    row.thinkingText,
    row.output_text
  ]
    .map((item) => flattenReasoningValue(item))
    .filter(Boolean)
    .join("\n")
    .trim();
}

function buildKoboldPromptFromMessages(
  messages: UnifiedGenerateMessage[],
  samplerConfig: Record<string, unknown>
): { prompt: string; memory: string } {
  const systemParts: string[] = [];
  const convoParts: string[] = [];
  for (const msg of messages) {
    const role = String(msg.role || "user");
    const text = flattenContentToText(msg.content).trim();
    if (!text) continue;
    if (role === "system" || role === "developer") {
      systemParts.push(text);
      continue;
    }
    if (role === "assistant") {
      convoParts.push(`${KOBOLD_TAGS.outputOpen}\n${text}\n${KOBOLD_TAGS.outputClose}`);
      continue;
    }
    if (role === "tool") {
      convoParts.push(`${KOBOLD_TAGS.inputOpen}\n[Tool]\n${text}\n${KOBOLD_TAGS.inputClose}`);
      continue;
    }
    convoParts.push(`${KOBOLD_TAGS.inputOpen}\n${text}\n${KOBOLD_TAGS.inputClose}`);
  }
  const customMemory = String(samplerConfig.koboldMemory || "").trim();
  const memoryBlocks = [
    customMemory,
    ...systemParts.map((part) => `${KOBOLD_TAGS.systemOpen}\n${part}\n${KOBOLD_TAGS.systemClose}`)
  ].filter(Boolean);
  return {
    memory: memoryBlocks.join("\n\n"),
    prompt: [...convoParts, KOBOLD_TAGS.outputOpen].join("\n\n")
  };
}

export async function unifiedGenerateText(params: {
  provider: UnifiedProviderRow;
  modelId: string;
  messages: UnifiedGenerateMessage[];
  samplerConfig?: Record<string, unknown>;
  apiParamPolicy?: unknown;
  signal?: AbortSignal;
  promptCacheKey?: string;
  responseFormat?: UnifiedResponseFormat;
  allowUnstructuredFallback?: boolean;
  /** Receive visible text as it is generated. OpenAI-compatible providers
   * stream; other provider types deliver the whole text once at the end. */
  onText?: (delta: string) => void;
}): Promise<{ content: string; reasoning: string; providerType: "openai" | "koboldcpp" | "custom"; usage?: ReturnType<typeof generationUsage> }> {
  const providerType = normalizeProviderType(params.provider.provider_type);
  const sc = params.samplerConfig || {};
  if(params.responseFormat && providerType!=="openai")throw new Error("JSON-schema output requires an OpenAI-compatible provider");

  if (providerType === "koboldcpp") {
    const koboldPolicy = normalizeApiParamPolicy(params.apiParamPolicy).kobold;
    const koboldSamplerConfig = buildKoboldSamplerConfig({
      samplerConfig: {
        ...sc,
        maxTokens: sc.maxTokens ?? 1024
      },
      apiParamPolicy: params.apiParamPolicy
    });
    const { prompt, memory } = buildKoboldPromptFromMessages(params.messages, koboldSamplerConfig);
    const body = buildKoboldGenerateBody({
      prompt,
      memory,
      samplerConfig: koboldSamplerConfig,
      includeMemory: koboldPolicy.memory
    });
    const response = await requestKoboldGenerate(params.provider, body, params.signal);
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(errText || `KoboldCpp request failed (${response.status})`);
    }
    const generated = extractKoboldGeneratedText(await response.json().catch(() => ({})));
    const split = splitThinkContent(generated);
    if (params.onText && split.content) params.onText(split.content);
    return { content: split.content, reasoning: split.reasoning, providerType };
  }

  if (providerType === "custom") {
    const generated = await completeCustomAdapter({
      provider: params.provider,
      modelId: params.modelId,
      systemPrompt: "",
      userPrompt: "",
      samplerConfig: sc,
      messages: params.messages,
      signal: params.signal
    });
    const split = splitThinkContent(generated);
    if (params.onText && split.content) params.onText(split.content);
    return { content: split.content, reasoning: split.reasoning, providerType };
  }

  const baseUrl = normalizeOpenAiBaseUrl(params.provider.base_url);
  const openAiSampling = buildOpenAiSamplingPayload({
    samplerConfig: sc,
    apiParamPolicy: params.apiParamPolicy,
    fields: ["temperature", "topP", "frequencyPenalty", "presencePenalty", "maxTokens", "stop"],
    defaults: {
      temperature: 0.7,
      topP: 1,
      frequencyPenalty: 0,
      presencePenalty: 0,
      maxTokens: 1024
    }
  });
  const payload = {
    model: params.modelId,
    ...promptCachePayload(baseUrl, params.modelId, params.promptCacheKey),
    messages: params.messages.map((message) => ({
      ...message,
      role: normalizeOpenAiMessageRole(String(message.role || "user"), params.provider)
    })),
    ...openAiSampling,
    ...(params.responseFormat?{response_format:params.responseFormat}:{})
  };
  const init = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.provider.api_key_cipher}`
    },
    signal: params.signal
  };
  const send = () => params.onText
    ? fetchChatStream(`${baseUrl}/chat/completions`, init, payload)
    : fetchProviderResponse(`${baseUrl}/chat/completions`, { ...init, body: JSON.stringify(payload) });
  const response = await (params.promptCacheKey ? withProviderSession(params.promptCacheKey, send) : send());
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    const schemaRejected=params.responseFormat && params.allowUnstructuredFallback &&
      [400,422,500,501].includes(response.status) && /response[_ -]?format|json[_ -]?schema|structured[ _-]?(?:output|response)|(?:schema|grammar).*(?:unsupported|invalid|reject|compil|not support)|(?:unsupported|invalid|reject|not support).*(?:schema|grammar)/i.test(errText);
    if(schemaRejected)return unifiedGenerateText({...params,responseFormat:undefined,allowUnstructuredFallback:false});
    throw new Error(errText || `OpenAI-compatible request failed (${response.status})`);
  }
  if (params.onText) {
    const streamed = await readOpenAiTextStream(response, params.onText, params.signal);
    const split = splitThinkContent(streamed.content);
    return { content: split.content, reasoning: split.reasoning, providerType, usage: generationUsage(streamed.usage) };
  }
  const body = await response.json().catch(() => ({})) as {
    usage?: { prompt_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    choices?: Array<{
      message?: {
        content?: unknown;
        reasoning?: unknown;
        reasoning_content?: unknown;
        reasoning_text?: unknown;
        reasoningText?: unknown;
        thinking?: unknown;
        thinking_content?: unknown;
        thinking_text?: unknown;
        thinkingText?: unknown;
      };
    }>;
    reasoning?: unknown;
    reasoning_content?: unknown;
    reasoning_text?: unknown;
    reasoningText?: unknown;
    thinking?: unknown;
    thinking_content?: unknown;
    thinking_text?: unknown;
    thinkingText?: unknown;
  };
  const message = body.choices?.[0]?.message;
  const directReasoning = [
    body.reasoning,
    body.reasoning_content,
    body.reasoning_text,
    body.reasoningText,
    body.thinking,
    body.thinking_content,
    body.thinking_text,
    body.thinkingText,
    message?.reasoning,
    message?.reasoning_content,
    message?.reasoning_text,
    message?.reasoningText,
    message?.thinking,
    message?.thinking_content,
    message?.thinking_text,
    message?.thinkingText
  ]
    .map((value) => flattenReasoningValue(value))
    .filter(Boolean)
    .join("\n\n")
    .trim();
  const split = splitThinkContent(normalizeAssistantContent(message?.content));
  return {
    content: split.content,
    reasoning: [directReasoning, split.reasoning].filter(Boolean).join("\n\n").trim(),
    providerType,
    usage: generationUsage(body.usage)
  };
}
