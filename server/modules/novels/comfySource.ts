import { novelComfySource, type NovelConfig } from "../../../src/shared/types/novels.js";
import { findComfyPreset, normalizeComfySettings } from "../../services/comfyui.js";
import { novelSettings } from "./endpoint.js";

export const MISSING_NOVEL_WORKFLOW = "Add a ComfyUI workflow in Settings → Tools → ComfyUI, or import one for this novel";

/** The config images are rendered with: a "global" novel takes the URL,
 * workflow and text nodes from Settings at render time and never stores them. */
export function novelComfyConfig(config: NovelConfig): NovelConfig {
  if (novelComfySource(config) === "custom") return config;
  const comfy = normalizeComfySettings(novelSettings());
  const preset = findComfyPreset(comfy, config.comfyWorkflowId);
  return { ...config, comfyUrl: comfy.comfyUrl, workflow: preset?.workflow ?? null, positiveNode: preset?.positiveNode ?? "", negativeNode: preset?.negativeNode ?? "" };
}
