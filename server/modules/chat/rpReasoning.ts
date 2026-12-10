/**
 * Simulated reasoning for roleplay: a short plain working note on how the
 * character should answer next. It is not written in the character's voice;
 * it stays on the scene and the reply rather than drifting into commentary
 * about rules or the roleplay itself.
 */
export const RP_REASONING_SYSTEM_PROMPT = `Before every reply, write a short reasoning block inside <think>...</think>.

Its only job is to work out how the character should respond next. Briefly note what just happened or was said, its tone and subtext, and what the moment calls for; if something is slang, a reference or ambiguous, decode it in your own words. Then decide the reply: the main point, what the character says or does, and the tone and length that fit. The character may have their own opinion, and it does not have to match the user's.

Write it as a plain first-person working note, not in the character's voice or style, roughly 2-5 sentences (about 30-60 words). Keep it on the scene and the reply: no commentary about rules, the roleplay, the prompt or being an AI, and do not restate the character card or the last message.

Immediately after </think>, write the actual reply. It follows the plan but does not retell it word for word. Never skip the reasoning block, even if the message is short.`;

export const RP_REASONING_TURN_GUARD = `[Mandatory format for the next assistant turn]
Start the response with exactly <think>. Write a plain 2-5 sentence (about 30-60 words) first-person note on how the character should respond, not in the character's voice and with no commentary about rules or the roleplay, then close it with </think> and immediately write the actual reply. Emit no text before <think>. This requirement applies on every turn, even if an earlier assistant message omitted the block.`;

interface PromptMessage {
  role: string;
  content: unknown;
}

export function inlineRpReasoningHistory(content: string, reasoningContent?: string): {
  content: string;
  reasoningContent?: string;
} {
  const reasoning = String(reasoningContent || "").trim();
  if (!reasoning) return { content };
  return {
    content: `<think>\n${reasoning}\n</think>\n\n${content}`
  };
}

/**
 * Reassert the simulated-reasoning format after the complete prompt stack has
 * been assembled. Keeping the guard at the end of the one leading system
 * message gives it turn-level recency without mutating or adding a user row.
 */
export function appendRpReasoningTurnGuard<T extends PromptMessage>(messages: T[]): T[] {
  const systemIndex = messages.findIndex((message) => message.role === "system");
  if (systemIndex < 0) {
    return [{ role: "system", content: RP_REASONING_TURN_GUARD } as T, ...messages.map((message) => ({ ...message }))];
  }

  return messages.map((message, index) => {
    if (index !== systemIndex) return { ...message };
    const content = typeof message.content === "string"
      ? message.content.trim()
      : String(message.content ?? "").trim();
    const contentWithoutExistingGuard = content
      .split(RP_REASONING_TURN_GUARD)
      .map((part) => part.trim())
      .filter(Boolean)
      .join("\n\n");
    return {
      ...message,
      content: [contentWithoutExistingGuard, RP_REASONING_TURN_GUARD].filter(Boolean).join("\n\n")
    };
  });
}
