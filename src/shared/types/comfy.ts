/** A ComfyUI API-format workflow saved once in Settings and reused by novels
 * and the chat image tool. Empty node IDs mean automatic detection. */
export interface ComfyWorkflowPreset {
  id: string;
  name: string;
  /** Told to the model so it can pick a workflow, e.g. "anime portraits, SDXL". */
  description: string;
  workflow: Record<string, unknown>;
  positiveNode: string;
  negativeNode: string;
}
export interface ComfySettings {
  comfyUrl: string;
  comfyWorkflows: ComfyWorkflowPreset[];
  /** "" or a missing ID falls back to the first workflow. */
  comfyDefaultWorkflowId: string;
  /** Offer `comfyui_generate_image` to chat models when tool calling is on. */
  comfyChatToolEnabled: boolean;
  /** User text for the tool description; "" uses DEFAULT_COMFY_CHAT_TOOL_DESCRIPTION.
   * The workflow list is always appended so the model can pick one. */
  comfyChatToolDescription: string;
}
export const DEFAULT_COMFY_CHAT_TOOL_DESCRIPTION = "Draw an image with the user's ComfyUI and show it in the chat.";
export const MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS = 800;
export interface ComfyCheckResult { reachable: boolean; workflowOk: boolean; positiveNode?: string; negativeNode?: string; error?: string }
export const DEFAULT_COMFY_URL = "http://127.0.0.1:8188";
export const MAX_COMFY_WORKFLOWS = 12;
export const MAX_COMFY_WORKFLOW_CHARS = 300000;
/** API format is a map of node ID → { class_type, inputs }; the editor format has `nodes`. */
export function isComfyApiWorkflow(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || "nodes" in value) return false;
  return Object.values(value).some((node) => node && typeof node === "object" && !Array.isArray(node)
    && typeof node.class_type === "string" && node.inputs && typeof node.inputs === "object");
}
