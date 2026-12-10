/** Pure helpers that turn raw tool-call / reasoning traces into something readable. */

const MCP_NAME = /^mcp_(.+?)__(.+)$/;
const TOOL_ERROR = /^\s*(Tool error:|Tool execution failed|Tool not found:)/;

/** `mcp_weather__get_forecast` → tool `get_forecast` from source `weather`. */
export function splitToolName(name: string): { tool: string; source: string } {
  const raw = String(name || "").trim() || "tool";
  const match = raw.match(MCP_NAME);
  return match ? { tool: match[2], source: match[1] } : { tool: raw, source: "" };
}

function clip(text: string, max: number) {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, max - 1).trimEnd()}…` : single;
}

function parseArgs(args: string): unknown {
  try { return JSON.parse(args); } catch { return undefined; }
}

/** One short line describing what the call was about, e.g. the search query. */
export function summarizeToolArgs(args: string, max = 72): string {
  const source = String(args || "").trim();
  if (!source || source === "{}") return "";
  const parsed = parseArgs(source);
  if (parsed === undefined) return clip(source, max);
  if (parsed === null || typeof parsed !== "object") return clip(String(parsed), max);
  const values = Object.values(parsed as Record<string, unknown>);
  const primitive = values.find((value) => typeof value === "string" && value.trim())
    ?? values.find((value) => typeof value === "number" || typeof value === "boolean");
  if (primitive !== undefined) return clip(String(primitive), max);
  return values.length ? clip(JSON.stringify(parsed), max) : "";
}

/** Arguments for the details view: pretty JSON when possible, raw text otherwise. */
export function formatToolArgs(args: string): string {
  const source = String(args || "").trim();
  if (!source) return "{}";
  const parsed = parseArgs(source);
  return parsed === undefined ? source : JSON.stringify(parsed, null, 2);
}

export function isToolErrorResult(result: string | undefined): boolean {
  return TOOL_ERROR.test(String(result || ""));
}

export function countWords(text: string): number {
  const matches = String(text || "").match(/[\p{L}\p{N}]+/gu);
  return matches ? matches.length : 0;
}

/** The latest few hundred characters, cut at a word, for the live "thinking" peek. */
export function reasoningTail(text: string, max = 260): string {
  const source = String(text || "").replace(/\s+/g, " ").trim();
  if (source.length <= max) return source;
  const slice = source.slice(-max);
  const space = slice.indexOf(" ");
  return `…${space > 0 && space < 40 ? slice.slice(space + 1) : slice}`;
}
