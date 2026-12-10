import type { PriorToolCall } from "../../domain/rpEngine.js";

type ToolDefinition = { function: { name: string; description: string } };

type HistoryMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: unknown;
  reasoning_content?: string;
  tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: string } }>;
  tool_call_id?: string;
  tool_history?: PriorToolCall[];
};

/**
 * Replays earlier tool calls as real tool_calls + tool results before the reply
 * they produced. Without them the model only sees its past "I'm generating it…"
 * text and learns to narrate tool use instead of calling tools. Calls to tools
 * that are no longer exposed are dropped: some providers reject unknown names.
 */
export function expandPriorToolHistory<T extends HistoryMessage>(messages: T[], exposedNames: string[]): T[] {
  const allowed = new Set(exposedNames);
  const expanded: T[] = [];
  const usedIds = new Set<string>();
  for (const message of messages) {
    const { tool_history: history, ...rest } = message;
    const calls = (history ?? []).filter((call) => allowed.has(call.name));
    if (message.role === "assistant" && calls.length) {
      const ids = calls.map((call, index) => {
        let id = call.id || `prior_${expanded.length}_${index}`;
        while (usedIds.has(id)) id = `${id}_`;
        usedIds.add(id);
        return id;
      });
      expanded.push({
        role: "assistant",
        content: "",
        tool_calls: calls.map((call, index) => ({ id: ids[index], type: "function", function: { name: call.name, arguments: call.args || "{}" } }))
      } as T);
      calls.forEach((call, index) => expanded.push({ role: "tool", tool_call_id: ids[index], content: call.result } as T));
    }
    expanded.push(rest as T);
  }
  return expanded;
}

const POLICY_LINES = {
  conservative: "Call a tool only when the user asks for something a tool does; otherwise answer directly.",
  balanced: "Call a tool whenever the request needs what it does; otherwise answer directly.",
  aggressive: "Prefer calling tools whenever they can make the answer more accurate, current or complete."
} as const;

function firstSentence(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  const end = clean.search(/[.!?](\s|$)/);
  return (end > 0 ? clean.slice(0, end + 1) : clean).slice(0, 160);
}

/**
 * Turn-level tool instructions, appended to the one leading system message.
 * Roleplay prompts make models act out tool use ("it's rendering, wait") instead
 * of calling the tool, so the guide forbids claiming tool work without a call.
 */
export function buildToolGuide(tools: ToolDefinition[], policy: keyof typeof POLICY_LINES): string {
  const catalogue = tools.map((tool) => `- ${tool.function.name}: ${firstSentence(tool.function.description || "")}`).join("\n");
  return [
    "[Tools]",
    "You can call these tools through function calling:",
    catalogue,
    POLICY_LINES[policy],
    "When the user asks for something one of these tools does, call it in this same reply.",
    "Never say you are doing, will do or have done what a tool does (generating, searching, loading, retrying) unless you call the tool in this reply.",
    "Staying in character does not prevent tool calls: call the tool, then continue in character using its result.",
    "If a tool returns an error, say it failed; never pretend it worked."
  ].join("\n");
}
