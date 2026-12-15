/**
 * "Continue" asks for another reply without a new user message, which leaves the
 * request ending on the assistant's own turn. Strict chat templates reject that and
 * other models answer with nothing, so the request gets a closing user turn. It is
 * never stored: the timeline, exports and later prompts do not see it.
 */
export const CONTINUE_SCENE_TURN = "[The user adds nothing this turn. Carry the scene on from exactly where the last message stopped: stay in the same role, move the moment forward with something new, and do not repeat what is already written or decide anything for the user's character. Keep the language of the conversation and do not mention this note.]";

export const CONTINUE_REPLY_TURN = "[The user adds nothing this turn. Continue your last message from exactly where it stopped, without repeating it. Keep the language of the conversation and do not mention this note.]";

export function appendContinuationTurn<T extends { role: string; content: unknown }>(messages: T[], pureChat: boolean): T[] {
  if (messages[messages.length - 1]?.role !== "assistant") return messages;
  return [...messages, { role: "user", content: pureChat ? CONTINUE_REPLY_TURN : CONTINUE_SCENE_TURN } as T];
}
