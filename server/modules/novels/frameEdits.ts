import { randomUUID } from "crypto";
import type { NovelConfig, NovelIllustration, NovelStory } from "../../../src/shared/types/novels.js";
import { novelImageTargets } from "./images.js";
import { text } from "./normalize.js";
import { checkComfyWorkflow } from "../../services/comfyui.js";
import { MISSING_NOVEL_WORKFLOW, novelComfyConfig } from "./comfySource.js";

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const reset = (item: { status: string; url: string | null; jobId?: string; jobEndpoint?: string; error?: string }) => {
  item.status = "pending"; item.url = null; delete item.jobId; delete item.jobEndpoint; delete item.error;
};

/** Reader actions, always started by the user: change a picture's description
 * and/or seed and queue it for rendering again. Nothing is redrawn on its own. */
export function editNovelImage(story: NovelStory, id: string, input: { prompt?: unknown; reseed?: unknown }) {
  const target = novelImageTargets(story).find((item) => item.item.id === id);
  if (!target) throw fail("Illustration not found", 404);
  const prompt = typeof input.prompt === "string" ? text(input.prompt, 4000) : undefined;
  if (prompt === "" ) throw fail("Describe the picture first");
  if (prompt === undefined && input.reseed !== true) throw fail("Nothing to change");
  if (prompt !== undefined) target.item.prompt = prompt;
  if (input.reseed === true) target.item.seed = Math.floor(Math.random() * 2147483647);
  if (target.asset) { delete target.asset.cut; delete target.asset.attempts; }
  reset(target.item);
  return story;
}

/** Add (or replace) the picture that starts at one line. An empty description
 * uses the line itself; no language model is involved. */
export function addNovelFrame(story: NovelStory, sceneId: string, atLine: number, prompt: string) {
  const scene = story.scenes.find((item) => item.id === sceneId);
  if (!scene) throw fail("Scene not found", 404);
  const line = scene.lines[atLine];
  if (!Number.isInteger(atLine) || !line) throw fail("Line not found", 404);
  const description = text(prompt, 4000) || text(line.text, 4000);
  const speaker = line.speaker.trim().toLocaleLowerCase();
  const characterIds = speaker ? scene.memory.characters.filter((c) => c.name.toLocaleLowerCase() === speaker).map((c) => c.id).slice(0, 1) : [];
  const existing = scene.illustrations.find((frame) => frame.atLine === atLine);
  if (existing) { existing.prompt = description; existing.seed = Math.floor(Math.random() * 2147483647); reset(existing); return { story, frameId: existing.id }; }
  if (scene.illustrations.length >= 8) throw fail("This scene already has the maximum number of pictures");
  const frame: NovelIllustration = { id: randomUUID(), prompt: description, characterIds, atLine, seed: Math.floor(Math.random() * 2147483647), url: null, status: "pending" };
  scene.illustrations = [...scene.illustrations, frame].sort((a, b) => a.atLine - b.atLine);
  return { story, frameId: frame.id };
}

/** Check the server and the novel's workflow (its own or the one from Settings) without queueing any job. */
export function checkComfy(config: NovelConfig, signal: AbortSignal) {
  const resolved = novelComfyConfig(config);
  return checkComfyWorkflow(resolved.comfyUrl, resolved.workflow, resolved, signal, MISSING_NOVEL_WORKFLOW);
}
