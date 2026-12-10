import { describe, expect, it } from "vitest";
import { countWords, formatToolArgs, isToolErrorResult, reasoningTail, splitToolName, summarizeToolArgs } from "./toolCallDisplay";

describe("toolCallDisplay", () => {
  it("splits MCP call names into tool and source", () => {
    expect(splitToolName("mcp_lore__search_lore")).toEqual({ tool: "search_lore", source: "lore" });
    expect(splitToolName("comfy_generate_image")).toEqual({ tool: "comfy_generate_image", source: "" });
    expect(splitToolName("")).toEqual({ tool: "tool", source: "" });
  });

  it("summarizes arguments by their first meaningful value", () => {
    expect(summarizeToolArgs('{"query":"Северные врата","limit":5}')).toBe("Северные врата");
    expect(summarizeToolArgs('{"sides":20}')).toBe("20");
    expect(summarizeToolArgs("{}")).toBe("");
    expect(summarizeToolArgs('{"nested":{"a":1}}')).toBe('{"nested":{"a":1}}');
    expect(summarizeToolArgs("not json at all")).toBe("not json at all");
    expect(summarizeToolArgs(JSON.stringify({ q: "x".repeat(200) }), 20)).toHaveLength(20);
  });

  it("pretty-prints JSON arguments and keeps raw text otherwise", () => {
    expect(formatToolArgs('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(formatToolArgs("raw")).toBe("raw");
    expect(formatToolArgs("")).toBe("{}");
  });

  it("recognizes the server's tool failure messages", () => {
    expect(isToolErrorResult("Tool error:\nRegion not found")).toBe(true);
    expect(isToolErrorResult("Tool execution failed (x): boom")).toBe(true);
    expect(isToolErrorResult("Tool not found: x")).toBe(true);
    expect(isToolErrorResult("The tool error was fixed yesterday")).toBe(false);
    expect(isToolErrorResult(undefined)).toBe(false);
  });

  it("counts words in any script and keeps the tail of long reasoning", () => {
    expect(countWords("Лира — картограф, 3 карты.")).toBe(4);
    expect(countWords("")).toBe(0);
    const tail = reasoningTail("word ".repeat(200), 50);
    expect(tail.startsWith("…")).toBe(true);
    expect(tail.length).toBeLessThanOrEqual(51);
    expect(reasoningTail("short")).toBe("short");
  });
});
