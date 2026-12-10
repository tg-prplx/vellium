import { describe, expect, it } from "vitest";
import { prepareOpenAiCompatibleMessages } from "./providerMessages.js";
import { isToolsUnsupportedError } from "./tooling.js";
import { buildToolGuide, expandPriorToolHistory } from "./toolHistory.js";

const generate = { id: "call_1", name: "comfy_generate_image", args: "{\"prompt\":\"green hair\"}", result: "Image generated and shown to the user." };

describe("prior tool history", () => {
  it("replays an earlier turn's tool calls before the reply they produced", () => {
    const expanded = expandPriorToolHistory([
      { role: "system", content: "sys" },
      { role: "user", content: "draw her" },
      { role: "assistant", content: "Here she is.", reasoning_content: "ok", tool_history: [generate] },
      { role: "user", content: "again" }
    ], ["comfy_generate_image"]);

    expect(expanded).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "draw her" },
      { role: "assistant", content: "", tool_calls: [{ id: "call_1", type: "function", function: { name: "comfy_generate_image", arguments: "{\"prompt\":\"green hair\"}" } }] },
      { role: "tool", tool_call_id: "call_1", content: "Image generated and shown to the user." },
      { role: "assistant", content: "Here she is.", reasoning_content: "ok" },
      { role: "user", content: "again" }
    ]);
  });

  it("drops calls to tools that are no longer exposed and keeps call ids unique", () => {
    type Message = Parameters<typeof expandPriorToolHistory>[0][number];
    const expanded = expandPriorToolHistory<Message>([
      { role: "assistant", content: "a", tool_history: [{ ...generate, name: "gone_tool" }] },
      { role: "assistant", content: "b", tool_history: [generate] },
      { role: "assistant", content: "c", tool_history: [generate] }
    ], ["comfy_generate_image"]);
    expect(expanded[0]).toEqual({ role: "assistant", content: "a" });
    const ids = expanded.flatMap((message) => message.tool_calls?.map((call) => call.id) ?? []);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(expanded.every((message) => !("tool_history" in message))).toBe(true);
  });

  it("never sends the internal field to a provider", () => {
    for (const base of ["https://api.openai.com/v1", "https://opencode.ai/inference/go/v1"]) {
      const [message] = prepareOpenAiCompatibleMessages(base, [{ role: "assistant", content: "x", tool_history: [generate] }]);
      expect(message).not.toHaveProperty("tool_history");
    }
  });

  it("tells the model to call tools instead of narrating them", () => {
    const guide = buildToolGuide([{ function: { name: "comfy_generate_image", description: "Generate an image with ComfyUI. Use for pictures." } }], "balanced");
    expect(guide).toContain("- comfy_generate_image: Generate an image with ComfyUI.");
    expect(guide).toContain("call it in this same reply");
    expect(guide).toContain("Never say you are doing, will do or have done what a tool does");
    expect(guide).toContain("Staying in character does not prevent tool calls");
  });

  it("falls back to a tool-less reply only when the provider rejects the tools parameter", () => {
    expect(isToolsUnsupportedError("[API Error: 400] {\"error\":\"tools is not supported for this model\"}")).toBe(true);
    expect(isToolsUnsupportedError("[API Error: 422] Extra inputs are not permitted: tool_choice")).toBe(true);
    expect(isToolsUnsupportedError("[API Error: 500] internal error in tool parser")).toBe(false);
    expect(isToolsUnsupportedError("MCP tool discovery failed: spawn ENOENT")).toBe(false);
    expect(isToolsUnsupportedError("Provider request failed: POST /chat/completions (ECONNREFUSED)")).toBe(false);
    expect(isToolsUnsupportedError("[API Error: 400] messages: tool_call_id abc not found")).toBe(false);
  });
});
