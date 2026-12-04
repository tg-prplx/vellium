import { novelImagePrompt } from "./imagePrompt.js";
import type { NovelAsset, NovelConfig, NovelIllustration, NovelScene, NovelStory } from "../../../src/shared/types/novels.js";
import { assertNovelEndpoint } from "./endpoint.js";
import { patchComfyWorkflow } from "../../services/comfyWorkflow.js";
import { fetchComfyImage, storeComfyImage, submitComfyJob } from "../../services/comfyui.js";
import { MISSING_NOVEL_WORKFLOW, novelComfyConfig } from "./comfySource.js";
import { writeNovel } from "./repository.js";
import { decodePng, encodePng } from "./png.js";
import { cutoutBackground } from "./cutout.js";

type Job = NovelIllustration | NovelAsset;

/** Queue one patched workflow in ComfyUI for a novel and return its prompt ID. */
export const submitNovelJob = (config: NovelConfig, graph: Record<string, unknown>, storyId: string, signal: AbortSignal) =>
  submitComfyJob(config.comfyUrl, graph, `vellium-novel-${storyId}`, signal);
interface Target { item: Job; scene?: NovelScene; asset?: NovelAsset }

/** Backgrounds first (the stage is usable soonest), then sprites, then frames. */
export function novelImageTargets(story: NovelStory): Target[] {
  return [
    ...Object.values(story.backgrounds || {}).map((asset) => ({ item: asset, asset })),
    ...Object.values(story.sprites || {}).map((asset) => ({ item: asset, asset })),
    ...story.scenes.flatMap((scene) => scene.illustrations.map((frame) => ({ item: frame as Job, scene })))
  ];
}

/** Submit (or resume) one ComfyUI job and download its image. Job IDs are
 * persisted as soon as ComfyUI accepts the prompt so a cancelled render can
 * resume without submitting a duplicate. */
async function renderJob(story: NovelStory, config: NovelConfig, item: Job, prompt: string, size: { width: number; height: number } | undefined, persist: () => void, signal: AbortSignal) {
  const graph = patchComfyWorkflow(config.workflow!, config, prompt, item.seed, size);
  let promptId = item.status === "pending" && item.jobEndpoint === config.comfyUrl ? item.jobId : undefined;
  if (!promptId) {
    promptId = await submitNovelJob(config, graph, story.id, signal);
    item.jobId = promptId; item.jobEndpoint = config.comfyUrl; item.status = "pending";
    persist();
  }
  return fetchComfyImage(config.comfyUrl, promptId, graph, signal);
}

/** Remove a sprite's chroma backdrop. One fresh seed is tried when the result
 * does not look like a single figure; after that the plain image is kept. */
function cutSprite(data: Buffer, ext: string) {
  if (ext !== "png") return null;
  const image = decodePng(data);
  if (!image) return null;
  const result = cutoutBackground(image.rgba, image.width, image.height);
  return result.ok ? encodePng({ width: image.width, height: image.height, rgba: result.rgba }) : null;
}

export async function renderNovelImages(story: NovelStory, signal: AbortSignal, retryId?: string): Promise<NovelStory> {
  const config = novelComfyConfig(story.config);
  if (!config.workflow) throw Object.assign(new Error(MISSING_NOVEL_WORKFLOW), { status: 400 });
  assertNovelEndpoint(config.comfyUrl);
  if (retryId && !novelImageTargets(story).some((target) => target.item.id === retryId)) throw Object.assign(new Error("Illustration not found"), { status: 404 });
  let current = story;
  const persist = () => { current = writeNovel(current, current.revision); };
  // Sequential jobs keep a shared ComfyUI queue usable, and each image is durable independently.
  for (const { item, scene, asset } of novelImageTargets(current)) {
    if (retryId ? item.id !== retryId : item.status !== "pending") continue;
    signal.throwIfAborted();
    try {
      let output: { data: Buffer; ext: string };
      for (;;) {
        const prompt = asset ? asset.prompt : novelImagePrompt(current, scene!, item as NovelIllustration);
        const rendered = await renderJob(current, config, item, prompt, asset ? { width: asset.width, height: asset.height } : undefined, persist, signal);
        if (asset?.kind !== "sprite") { output = rendered; break; }
        const cut = cutSprite(rendered.data, rendered.ext);
        if (cut) { output = { data: cut, ext: "png" }; asset.cut = true; break; }
        if ((asset.attempts || 0) < 1) {
          asset.attempts = (asset.attempts || 0) + 1; asset.seed = Math.floor(Math.random() * 2147483647);
          delete asset.jobId; delete asset.jobEndpoint; persist(); continue;
        }
        output = rendered; asset.cut = false; break;
      }
      item.url = await storeComfyImage(output.data, output.ext, "novel"); item.status = "ready"; delete item.error;
    } catch (error) {
      if (signal.aborted) throw error;
      item.status = "error"; item.error = error instanceof Error ? error.message : String(error);
    }
    persist();
  }
  return current;
}
