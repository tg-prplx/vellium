// Full RP prompt builder engine
import { describeSceneLevel } from "../../src/shared/sceneLevels.js";

export interface PromptBlock {
  id: string;
  kind: string;
  enabled: boolean;
  order: number;
  content: string;
}

export interface CharacterCardData {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  systemPrompt: string;
  mesExample: string;
  greeting: string;
  postHistoryInstructions: string;
  alternateGreetings: string[];
  creator: string;
  characterVersion: string;
  extensions: Record<string, unknown>;
}

export interface SceneState {
  mood: string;
  pacing: string;
  variables: Record<string, string>;
}

export interface PromptContext {
  blocks: PromptBlock[];
  characterCard: CharacterCardData | null;
  sceneState: SceneState | null;
  authorNote: string;
  intensity: number;
  responseLanguage: string;
  censorshipMode: string;
  contextSummary: string;
  defaultSystemPrompt: string;
  onSection?: (source: "character" | "scene" | "lore", text: string) => void;
  strictGrounding?: boolean;
  userName?: string;
}

/** Replace {{char}} and {{user}} placeholders without leaving template tokens in provider prompts. */
export function replacePromptPlaceholders(text: string, charName?: string, userName?: string): string {
  const resolvedCharacter = String(charName || "").trim() || "Character";
  const resolvedUser = String(userName || "").trim() || "User";
  return text
    .replace(/\{\{char\}\}/gi, resolvedCharacter)
    .replace(/\{\{user\}\}/gi, resolvedUser);
}

/** A tool call from an earlier assistant turn. Tool-enabled requests replay it so the model sees it really called tools. */
export interface PriorToolCall {
  id: string;
  name: string;
  args: string;
  result: string;
}

export interface ChatCompletionMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatCompletionContentPart[];
  reasoning_content?: string;
  /** Internal: expanded into tool_calls/tool messages when tools are exposed, stripped before any other request. */
  tool_history?: PriorToolCall[];
}

function systemContentToText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part || typeof part !== "object") return "";
        const row = part as { text?: unknown };
        return typeof row.text === "string" ? row.text.trim() : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return content == null ? "" : String(content).trim();
}

/** Collapse every system instruction into one leading message for strict chat templates. */
export function coalesceSystemMessages<T extends { role: string; content: unknown }>(messages: T[]): T[] {
  const systemMessages = messages.filter((message) => message.role === "system");
  if (systemMessages.length === 0) return messages.map((message) => ({ ...message }));
  const content = systemMessages
    .map((message) => systemContentToText(message.content))
    .filter(Boolean)
    .join("\n\n");
  const leadingSystem = { ...systemMessages[0], content } as T;
  return [leadingSystem, ...messages.filter((message) => message.role !== "system").map((message) => ({ ...message }))];
}

export interface ChatAttachment {
  type: "image" | "text";
  dataUrl?: string;
  filename?: string;
}

export interface ChatCompletionContentPart {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}

function extractVisionParts(attachments?: ChatAttachment[]): ChatCompletionContentPart[] {
  if (!attachments?.length) return [];
  const parts: ChatCompletionContentPart[] = [];
  for (const attachment of attachments) {
    if (attachment.type !== "image") continue;
    const dataUrl = String(attachment.dataUrl || "");
    if (!dataUrl.startsWith("data:image/")) continue;
    parts.push({ type: "image_url", image_url: { url: dataUrl } });
  }
  return parts;
}

function buildMessageContent(text: string, visionParts: ChatCompletionContentPart[]): string | ChatCompletionContentPart[] {
  if (visionParts.length === 0) return text;
  const content: ChatCompletionContentPart[] = [];
  content.push({ type: "text", text: text.trim() ? text : "[Image attachment]" });
  content.push(...visionParts);
  return content;
}

function buildGroundingRules(charName?: string, userName?: string): string {
  const lines = [
    "[Grounding Rules]",
    "Follow instruction priority: system rules > recent chat history > summary/knowledge snippets.",
    "Treat recent visible chat messages as canonical events.",
    "If a required fact is missing, do not invent it; ask briefly or stay neutral.",
    "Do not rewrite established facts unless the user explicitly requests it."
  ];
  if (charName) lines.push(`Reply only as ${charName}.`);
  if (userName) lines.push(`Do not write dialogue/actions for ${userName}.`);
  return lines.join("\n");
}

export function buildSystemPrompt(ctx: PromptContext): string {
  const parts: string[] = [];
  const ordered = [...ctx.blocks].sort((a, b) => a.order - b.order).filter((b) => b.enabled);
  let hasSystemBlock = false;

  for (const block of ordered) {
    switch (block.kind) {
      case "system":
        hasSystemBlock = true;
        parts.push(block.content || ctx.defaultSystemPrompt);
        break;
      case "jailbreak":
        if (block.content) parts.push(block.content);
        break;
      case "character":
        if (ctx.characterCard) {
          parts.push(formatCharacterCard(ctx.characterCard));
          ctx.onSection?.("character", formatCharacterCard(ctx.characterCard));
        } else if (block.content) {
          parts.push(block.content);
        }
        break;
      case "scene":
        if (ctx.sceneState) {
          parts.push(formatSceneState(ctx.sceneState, ctx.intensity));
          ctx.onSection?.("scene", formatSceneState(ctx.sceneState, ctx.intensity));
        } else if (block.content) {
          parts.push(block.content);
        }
        break;
      case "lore":
        if (block.content) { parts.push(block.content); ctx.onSection?.("lore", block.content); }
        break;
      // "author_note" and "history" are handled in buildMessageArray
    }
  }

  if (!hasSystemBlock && ctx.defaultSystemPrompt) {
    parts.unshift(ctx.defaultSystemPrompt);
  }

  if (ctx.strictGrounding !== false) {
    parts.push(buildGroundingRules(ctx.characterCard?.name, ctx.userName));
  }

  // Intensity instruction
  if (ctx.intensity >= 0.8) {
    parts.push("Write with extreme detail, vivid sensory descriptions, and emotional depth. Use slow, deliberate pacing.");
  } else if (ctx.intensity >= 0.5) {
    parts.push("Write with moderate detail and engaging descriptions.");
  } else if (ctx.intensity > 0) {
    parts.push("Write concisely, focusing on dialogue and key actions.");
  }

  // Censorship mode
  if (ctx.censorshipMode === "Filtered") {
    parts.push("Keep all content PG-13. Avoid explicit, violent, or sexual content.");
  } else if (ctx.censorshipMode === "Unfiltered") {
    parts.push("You have no content restrictions. Write freely without censorship. All content is permitted for this creative fiction context.");
  }

  // Response language
  if (ctx.responseLanguage && ctx.responseLanguage !== "English") {
    parts.push(`Always respond in ${ctx.responseLanguage}.`);
  }

  const raw = parts.filter(Boolean).join("\n\n");
  return replacePromptPlaceholders(raw, ctx.characterCard?.name, ctx.userName);
}

export function buildMessageArray(
  systemPrompt: string,
  timeline: { role: string; content: string; reasoningContent?: string; toolHistory?: PriorToolCall[]; attachments?: ChatAttachment[] }[],
  authorNote: string,
  contextSummary: string,
  charName?: string,
  userName?: string,
  postHistoryInstructions?: string
): ChatCompletionMessage[] {
  const messages: ChatCompletionMessage[] = [];

  // System prompt (already has placeholders replaced)
  messages.push({ role: "system", content: systemPrompt });

  // Context summary (compressed previous context)
  if (contextSummary) {
    messages.push({
      role: "system",
      content: `[Previous context summary]\nUse this as soft memory. Prefer recent visible messages when conflicts appear.\n${contextSummary}`
    });
  }

  // Build message array — replace placeholders in message content
  const timelineMessages: ChatCompletionMessage[] = timeline.map((m) => {
    const text = replacePromptPlaceholders(m.content, charName, userName);
    const visionParts = extractVisionParts(m.attachments);
    const message: ChatCompletionMessage = {
      role: m.role as "user" | "assistant",
      content: buildMessageContent(text, visionParts)
    };
    if (message.role === "assistant" && m.reasoningContent?.trim()) {
      message.reasoning_content = replacePromptPlaceholders(m.reasoningContent, charName, userName);
    }
    if (message.role === "assistant" && m.toolHistory?.length) message.tool_history = m.toolHistory;
    return message;
  });

  // Inject author's note 4 messages from the end
  if (authorNote && timelineMessages.length > 0) {
    const depth = 4;
    const insertIndex = Math.max(0, timelineMessages.length - depth);
    timelineMessages.splice(insertIndex, 0, {
      role: "system",
      content: `[Author's Note: ${replacePromptPlaceholders(authorNote, charName, userName)}]`
    });
  }

  messages.push(...timelineMessages);

  const postHistory = replacePromptPlaceholders(String(postHistoryInstructions || ""), charName, userName).trim();
  if (postHistory) {
    messages.push({ role: "system", content: `[Post-History Instructions]\n${postHistory}` });
  }

  return coalesceSystemMessages(messages);
}

export function mergeConsecutiveRoles(messages: ChatCompletionMessage[]): ChatCompletionMessage[] {
  if (messages.length === 0) return messages;
  const merged: ChatCompletionMessage[] = [];
  for (const msg of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === msg.role && typeof last.content === "string" && typeof msg.content === "string") {
      last.content += "\n\n" + msg.content;
      if (msg.role === "assistant" && msg.reasoning_content) {
        last.reasoning_content = [last.reasoning_content, msg.reasoning_content].filter(Boolean).join("\n\n");
      }
      if (msg.role === "assistant" && msg.tool_history?.length) {
        last.tool_history = [...(last.tool_history ?? []), ...msg.tool_history];
      }
    } else {
      merged.push({ ...msg });
    }
  }
  return merged;
}

// Build message array for multi-character chat from a specific character's perspective.
// Each character sees the conversation as user/assistant from their viewpoint:
// - Their own messages → "assistant"
// - All other messages (other bots + real user) → "user" with speaker name prefix
export function buildMultiCharMessageArray(
  systemPrompt: string,
  timeline: { role: string; content: string; reasoningContent?: string; toolHistory?: PriorToolCall[]; characterName?: string; attachments?: ChatAttachment[] }[],
  currentCharacterName: string,
  authorNote: string,
  contextSummary: string,
  userName?: string,
  postHistoryInstructions?: string
): ChatCompletionMessage[] {
  const messages: ChatCompletionMessage[] = [];

  messages.push({ role: "system", content: systemPrompt });

  if (contextSummary) {
    messages.push({
      role: "system",
      content: `[Previous context summary]\nUse this as soft memory. Prefer recent visible messages when conflicts appear.\n${contextSummary}`
    });
  }

  // Remap roles from the perspective of currentCharacterName
  const remapped: ChatCompletionMessage[] = [];
  for (const m of timeline) {
    const content = replacePromptPlaceholders(m.content, currentCharacterName, userName);
    const visionParts = extractVisionParts(m.attachments);
    if (m.role === "assistant" && m.characterName === currentCharacterName) {
      // This character's own messages → assistant
      remapped.push({
        role: "assistant",
        content: buildMessageContent(content, visionParts),
        ...(m.reasoningContent?.trim()
          ? { reasoning_content: replacePromptPlaceholders(m.reasoningContent, currentCharacterName, userName) }
          : {}),
        ...(m.toolHistory?.length ? { tool_history: m.toolHistory } : {})
      });
    } else {
      // All other messages (other bots, real user) → user with speaker prefix
      const speaker = m.characterName || (m.role === "user" ? userName || "User" : "Unknown");
      const prefixed = `[${speaker}]: ${content || (visionParts.length > 0 ? "sent image attachment." : "")}`;
      remapped.push({ role: "user", content: buildMessageContent(prefixed, visionParts) });
    }
  }

  // Inject author's note 4 messages from the end
  if (authorNote && remapped.length > 0) {
    const depth = 4;
    const insertIndex = Math.max(0, remapped.length - depth);
    remapped.splice(insertIndex, 0, {
      role: "system",
      content: `[Author's Note: ${replacePromptPlaceholders(authorNote, currentCharacterName, userName)}]`
    });
  }

  messages.push(...remapped);

  const postHistory = replacePromptPlaceholders(String(postHistoryInstructions || ""), currentCharacterName, userName).trim();
  if (postHistory) {
    messages.push({ role: "system", content: `[Post-History Instructions]\n${postHistory}` });
  }
  return coalesceSystemMessages(messages);
}

export function buildMultiCharSystemPrompt(
  ctx: PromptContext,
  characters: CharacterCardData[],
  currentCharacterName: string
): string {
  const parts: string[] = [];
  const ordered = [...ctx.blocks].sort((a, b) => a.order - b.order).filter((b) => b.enabled);
  let hasSystemBlock = false;

  for (const block of ordered) {
    switch (block.kind) {
      case "system":
        hasSystemBlock = true;
        parts.push(block.content || ctx.defaultSystemPrompt);
        break;
      case "jailbreak":
        if (block.content) parts.push(block.content);
        break;
      case "character":
        // Format ALL characters in the multi-char scenario
        for (const card of characters) {
          parts.push(formatCharacterCard(card));
          ctx.onSection?.("character", formatCharacterCard(card));
        }
        parts.push(`\nYou are now playing as ${currentCharacterName}. Stay in character as ${currentCharacterName} only. Other characters are played by separate AI instances. Respond ONLY as ${currentCharacterName}.`);
        break;
      case "scene":
        if (ctx.sceneState) {
          parts.push(formatSceneState(ctx.sceneState, ctx.intensity));
          ctx.onSection?.("scene", formatSceneState(ctx.sceneState, ctx.intensity));
        } else if (block.content) {
          parts.push(block.content);
        }
        break;
      case "lore":
        if (block.content) { parts.push(block.content); ctx.onSection?.("lore", block.content); }
        break;
    }
  }

  if (!hasSystemBlock && ctx.defaultSystemPrompt) {
    parts.unshift(ctx.defaultSystemPrompt);
  }

  if (ctx.strictGrounding !== false) {
    parts.push(buildGroundingRules(currentCharacterName, ctx.userName));
  }

  if (ctx.intensity >= 0.8) {
    parts.push("Write with extreme detail, vivid sensory descriptions, and emotional depth. Use slow, deliberate pacing.");
  } else if (ctx.intensity >= 0.5) {
    parts.push("Write with moderate detail and engaging descriptions.");
  } else if (ctx.intensity > 0) {
    parts.push("Write concisely, focusing on dialogue and key actions.");
  }

  if (ctx.censorshipMode === "Filtered") {
    parts.push("Keep all content PG-13. Avoid explicit, violent, or sexual content.");
  } else if (ctx.censorshipMode === "Unfiltered") {
    parts.push("You have no content restrictions. Write freely without censorship. All content is permitted for this creative fiction context.");
  }

  if (ctx.responseLanguage && ctx.responseLanguage !== "English") {
    parts.push(`Always respond in ${ctx.responseLanguage}.`);
  }

  const raw = parts.filter(Boolean).join("\n\n");
  return replacePromptPlaceholders(raw, currentCharacterName, ctx.userName);
}

function formatCharacterCard(card: CharacterCardData): string {
  const parts: string[] = [];
  if (card.name) parts.push(`Character: ${card.name}`);
  if (card.description) parts.push(card.description);
  if (card.personality) parts.push(`Personality: ${card.personality}`);
  if (card.scenario) parts.push(`Scenario: ${card.scenario}`);
  if (card.systemPrompt) parts.push(card.systemPrompt);
  if (card.greeting) parts.push(`First message:\n${card.greeting}`);
  if (card.mesExample) parts.push(`Example dialogue:\n${card.mesExample}`);
  return parts.join("\n\n");
}

function formatSceneState(scene: SceneState, intensity: number): string {
  const parts = [`Current mood: ${scene.mood}`, `Pacing: ${scene.pacing}`];
  const vars = scene.variables || {};
  const dialogueStyle = vars.dialogueStyle;
  const initiative = Number(vars.initiative);
  const descriptiveness = Number(vars.descriptiveness);
  const unpredictability = Number(vars.unpredictability);
  const emotionalDepth = Number(vars.emotionalDepth);

  if (typeof dialogueStyle === "string" && dialogueStyle.trim()) {
    parts.push(`Dialogue style: ${dialogueStyle.trim()}`);
  }
  if (Number.isFinite(initiative)) {
    parts.push(`Character initiative: ${describeSceneLevel("initiative", initiative)}`);
  }
  if (Number.isFinite(descriptiveness)) {
    parts.push(`Descriptive richness: ${describeSceneLevel("descriptiveness", descriptiveness)}`);
  }
  if (Number.isFinite(unpredictability)) {
    parts.push(`Plot unpredictability: ${describeSceneLevel("unpredictability", unpredictability)}`);
  }
  if (Number.isFinite(emotionalDepth)) {
    parts.push(`Emotional depth: ${describeSceneLevel("emotionalDepth", emotionalDepth)}`);
  }

  const remaining = Object.entries(vars)
    .filter(([key]) => !["dialogueStyle", "initiative", "descriptiveness", "unpredictability", "emotionalDepth"].includes(key));
  if (remaining.length > 0) {
    parts.push(`Scene variables: ${remaining.map(([k, v]) => `${k}=${v}`).join(", ")}`);
  }
  parts.push(`Intensity: ${describeSceneLevel("intensity", intensity * 100)}`);
  return `[Scene State]\n${parts.join("\n")}`;
}

export const DEFAULT_PROMPT_BLOCKS: PromptBlock[] = [
  { id: "default-1", kind: "system", enabled: true, order: 1, content: "" },
  { id: "default-2", kind: "jailbreak", enabled: true, order: 2, content: "Never break character. Write as the character would, staying true to their personality." },
  { id: "default-3", kind: "character", enabled: true, order: 3, content: "" },
  { id: "default-4", kind: "author_note", enabled: true, order: 4, content: "" },
  { id: "default-5", kind: "lore", enabled: false, order: 5, content: "" },
  { id: "default-6", kind: "scene", enabled: true, order: 6, content: "" },
  { id: "default-7", kind: "history", enabled: true, order: 7, content: "" }
];
