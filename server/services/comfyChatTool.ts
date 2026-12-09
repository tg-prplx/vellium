import type { OpenAIToolDefinition } from "./mcp.js";
import { fetchComfyImage, findComfyPreset, normalizeComfySettings, storeComfyImage, submitComfyJob } from "./comfyui.js";
import { patchComfyWorkflow } from "./comfyWorkflow.js";
import { DEFAULT_COMFY_CHAT_TOOL_DESCRIPTION } from "../../src/shared/types/comfy.js";

export const COMFY_CHAT_TOOL_NAME = "comfyui_generate_image";

const size = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.round(Math.max(256, Math.min(2048, value)) / 8) * 8 : undefined;

/** The built-in image tool, offered only when it is switched on and a workflow exists. */
export function comfyChatTool(settings: unknown) {
  const comfy = normalizeComfySettings(settings);
  if (!comfy.comfyChatToolEnabled || !comfy.comfyWorkflows.length) return null;
  const names = comfy.comfyWorkflows.map((item) => item.name);
  const catalogue = comfy.comfyWorkflows.map((item) => `"${item.name}"${item.id === comfy.comfyDefaultWorkflowId ? " (default)" : ""}${item.description ? `: ${item.description}` : ""}`).join("; ");
  const definition: OpenAIToolDefinition = {
    type: "function",
    function: {
      name: COMFY_CHAT_TOOL_NAME,
      description: `${comfy.comfyChatToolDescription || DEFAULT_COMFY_CHAT_TOOL_DESCRIPTION} Workflows: ${catalogue}`.slice(0, 1000),
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "Positive prompt in the style the chosen workflow expects (usually English tags or a short description)." },
          negative_prompt: { type: "string", description: "Optional. Replaces the workflow's negative prompt." },
          ...(names.length > 1 ? { workflow: { type: "string", enum: names, description: "Optional. Defaults to the default workflow." } } : {}),
          width: { type: "integer", minimum: 256, maximum: 2048, description: "Optional. Omit to keep the workflow's resolution." },
          height: { type: "integer", minimum: 256, maximum: 2048, description: "Optional. Set together with width." },
          seed: { type: "integer", minimum: 0, description: "Optional. Random when omitted." }
        },
        required: ["prompt"]
      }
    }
  };

  async function execute(rawArgs: string | undefined, signal?: AbortSignal) {
    let parsed: unknown;
    try { parsed = JSON.parse(rawArgs?.trim() || "{}"); } catch { return { modelText: `Tool argument parsing error for ${COMFY_CHAT_TOOL_NAME}`, traceText: `Tool argument parsing error for ${COMFY_CHAT_TOOL_NAME}` }; }
    const args: Record<string, unknown> = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? { ...parsed } : {};
    const prompt = typeof args.prompt === "string" ? args.prompt.trim().slice(0, 4000) : "";
    if (!prompt) return { modelText: "Error: prompt is required", traceText: "Error: prompt is required" };
    const preset = findComfyPreset(comfy, typeof args.workflow === "string" ? args.workflow : undefined)!;
    const negative = typeof args.negative_prompt === "string" ? args.negative_prompt.trim().slice(0, 4000) : "";
    const width = size(args.width), height = size(args.height);
    const seed = typeof args.seed === "number" && Number.isInteger(args.seed) && args.seed >= 0 ? args.seed % 2147483647 : Math.floor(Math.random() * 2147483647);
    const jobSignal = signal ?? new AbortController().signal;
    try {
      const graph = patchComfyWorkflow(preset.workflow, { positiveNode: preset.positiveNode, negativeNode: preset.negativeNode,
        overrideWorkflowNegative: Boolean(negative), negativePrompt: negative, ...(width && height ? { width, height } : {}) }, prompt, seed);
      const promptId = await submitComfyJob(comfy.comfyUrl, graph, "vellium-chat", jobSignal);
      const image = await fetchComfyImage(comfy.comfyUrl, promptId, graph, jobSignal);
      const url = await storeComfyImage(image.data, image.ext, "comfy");
      const alt = prompt.replace(/[[\]\n]+/g, " ").slice(0, 120);
      const summary = `Image generated with workflow "${preset.name}" (seed ${seed}) and already shown to the user. Do not repeat its link.`;
      return { modelText: summary, traceText: JSON.stringify({ kind: "vellium_media_result", summary, media: [{ type: "image", url, markdown: `![${alt}](${url})` }] }) };
    } catch (error) {
      if (signal?.aborted) throw error;
      const message = `Tool execution failed (${COMFY_CHAT_TOOL_NAME}): ${error instanceof Error ? error.message : "Unknown error"}`;
      return { modelText: message, traceText: message };
    }
  }
  return { definition, execute };
}
