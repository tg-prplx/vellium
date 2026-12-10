import { roughTokenCount } from "../../db/utils.js";
import type { PriorToolCall } from "../../domain/rpEngine.js";
import { isLegacyChatFailure } from "../../../src/shared/chatGenerationError.js";

const REASONING_CALL_NAME = "__reasoning__";

interface TimelineMessage {
  id: string;
  role: string;
  content: string;
  parentId?: string | null;
  tokenCount?: number;
}

export type ReasoningAwareMessage<T extends TimelineMessage> = T & {
  reasoningContent?: string;
  toolHistory?: PriorToolCall[];
};

const PRIOR_TOOL_ARGS_MAX = 1500;
const PRIOR_TOOL_RESULT_MAX = 600;

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * A stored tool row as a compact prior call. Images become a short note (their
 * links already live in the reply); long results are clipped so replayed history
 * stays cheap.
 */
export function extractStoredToolCall(content: string, fallbackId: string): PriorToolCall | null {
  try {
    const parsed = JSON.parse(String(content || "")) as { kind?: unknown; name?: unknown; callId?: unknown; args?: unknown; result?: unknown };
    const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
    if (parsed.kind !== "tool_call" || !name || name === REASONING_CALL_NAME) return null;
    const rawArgs = typeof parsed.args === "string" ? parsed.args.trim() : "";
    let args = "{}";
    try { if (rawArgs) { JSON.parse(rawArgs); args = rawArgs.length <= PRIOR_TOOL_ARGS_MAX ? rawArgs : "{}"; } } catch { args = "{}"; }
    const media = extractStoredMediaReferences(content);
    const rawResult = typeof parsed.result === "string" ? parsed.result.trim() : "";
    const result = media.length
      ? media.length === 1 ? "Image generated and shown to the user." : `${media.length} images generated and shown to the user.`
      : clip(rawResult || "(empty)", PRIOR_TOOL_RESULT_MAX);
    const callId = typeof parsed.callId === "string" && parsed.callId.trim() ? parsed.callId.trim() : fallbackId;
    return { id: callId, name, args, result };
  } catch {
    return null;
  }
}

interface StoredMediaReference {
  url: string;
  markdown?: string;
}

const MARKDOWN_IMAGE_PATTERN = /!\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gi;

export function extractStoredReasoning(content: string): string {
  try {
    const parsed = JSON.parse(String(content || "")) as {
      kind?: unknown;
      name?: unknown;
      result?: unknown;
    };
    if (parsed.kind !== "tool_call" || parsed.name !== REASONING_CALL_NAME) return "";
    return typeof parsed.result === "string" ? parsed.result.trim() : "";
  } catch {
    return "";
  }
}

export function extractStoredMediaReferences(content: string): StoredMediaReference[] {
  try {
    const toolTrace = JSON.parse(String(content || "")) as {
      kind?: unknown;
      result?: unknown;
    };
    if (toolTrace.kind !== "tool_call" || typeof toolTrace.result !== "string") return [];
    const mediaTrace = JSON.parse(toolTrace.result) as {
      kind?: unknown;
      media?: Array<{ type?: unknown; url?: unknown; markdown?: unknown }>;
    };
    if (mediaTrace.kind !== "vellium_media_result" || !Array.isArray(mediaTrace.media)) return [];
    return mediaTrace.media.flatMap((item): StoredMediaReference[] => {
      if (!item || item.type !== "image") return [];
      const url = String(item.url || "").trim();
      if (!url) return [];
      const markdown = String(item.markdown || "").trim();
      return [{ url, markdown: markdown || undefined }];
    });
  } catch {
    return [];
  }
}

export function stripStoredMediaLinks(content: string, media: StoredMediaReference[]): string {
  if (media.length === 0) return content;
  const urls = new Set(media.map((item) => item.url));
  let sanitized = String(content || "");
  for (const item of media) {
    if (!item.markdown) continue;
    sanitized = sanitized.split(item.markdown).join("");
  }
  sanitized = sanitized.replace(MARKDOWN_IMAGE_PATTERN, (markdown, url: string) => (
    urls.has(String(url || "").trim()) ? "" : markdown
  ));
  const normalized = sanitized
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (normalized) return normalized;
  return media.length === 1
    ? "[Generated image shown to the user.]"
    : `[${media.length} generated images shown to the user.]`;
}

export function buildReasoningAwareTimeline<T extends TimelineMessage>(
  timeline: T[],
  includeReasoning: boolean
): Array<ReasoningAwareMessage<T>> {
  const reasoningByParent = new Map<string, string[]>();
  const mediaByParent = new Map<string, StoredMediaReference[]>();
  const toolsByParent = new Map<string, PriorToolCall[]>();
  for (const message of timeline) {
    if (message.role !== "tool" || !message.parentId) continue;
    const priorCall = extractStoredToolCall(message.content, `prior_${message.id}`);
    if (priorCall) {
      const values = toolsByParent.get(message.parentId) ?? [];
      values.push(priorCall);
      toolsByParent.set(message.parentId, values);
    }
    if (includeReasoning) {
      const reasoning = extractStoredReasoning(message.content);
      if (reasoning) {
        const values = reasoningByParent.get(message.parentId) ?? [];
        values.push(reasoning);
        reasoningByParent.set(message.parentId, values);
      }
    }
    const media = extractStoredMediaReferences(message.content);
    if (media.length > 0) {
      const values = mediaByParent.get(message.parentId) ?? [];
      values.push(...media);
      mediaByParent.set(message.parentId, values);
    }
  }

  return timeline
    .filter((message) => (message.role === "user" || message.role === "assistant") && !isLegacyChatFailure(message))
    .map((message) => {
      const content = message.role === "assistant"
        ? stripStoredMediaLinks(message.content, mediaByParent.get(message.id) ?? [])
        : message.content;
      const reasoningContent = message.role === "assistant"
        ? reasoningByParent.get(message.id)?.join("\n\n").trim()
        : "";
      const toolHistory = message.role === "assistant" ? toolsByParent.get(message.id) : undefined;
      if (!reasoningContent && !toolHistory && content === message.content) return { ...message };
      return {
        ...message,
        content,
        reasoningContent,
        ...(toolHistory ? { toolHistory } : {}),
        tokenCount: roughTokenCount([content, reasoningContent].filter(Boolean).join("\n"))
      };
    });
}
