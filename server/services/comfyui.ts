import { setTimeout as pause } from "node:timers/promises";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import { UPLOADS_DIR } from "../db.js";
import { assertNovelEndpoint } from "../modules/novels/endpoint.js";
import { hasComfyText, patchComfyWorkflow, type ComfyPatchOptions } from "./comfyWorkflow.js";
import {
  DEFAULT_COMFY_URL, MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS, MAX_COMFY_WORKFLOWS, MAX_COMFY_WORKFLOW_CHARS,
  type ComfyCheckResult, type ComfySettings, type ComfyWorkflowPreset
} from "../../src/shared/types/comfy.js";

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

/** Settings boundary: malformed presets are dropped one by one, never the whole list. */
export function normalizeComfySettings(raw: unknown): ComfySettings {
  const source = record(raw);
  const ids = new Set<string>();
  const comfyWorkflows: ComfyWorkflowPreset[] = [];
  for (const item of Array.isArray(source.comfyWorkflows) ? source.comfyWorkflows : []) {
    if (comfyWorkflows.length >= MAX_COMFY_WORKFLOWS) break;
    const row = record(item); const workflow = record(row.workflow);
    if (!Object.keys(workflow).length || "nodes" in workflow || JSON.stringify(workflow).length > MAX_COMFY_WORKFLOW_CHARS) continue;
    let id = text(row.id, 100) || randomUUID();
    if (ids.has(id)) id = randomUUID();
    ids.add(id);
    comfyWorkflows.push({ id, name: text(row.name, 120) || `Workflow ${comfyWorkflows.length + 1}`, description: text(row.description, 1000),
      workflow, positiveNode: text(row.positiveNode, 100), negativeNode: text(row.negativeNode, 100) });
  }
  const preferred = text(source.comfyDefaultWorkflowId, 100);
  return {
    comfyUrl: text(source.comfyUrl, 2000) || DEFAULT_COMFY_URL,
    comfyWorkflows,
    comfyDefaultWorkflowId: ids.has(preferred) ? preferred : comfyWorkflows[0]?.id || "",
    comfyChatToolEnabled: source.comfyChatToolEnabled === true,
    comfyChatToolDescription: text(source.comfyChatToolDescription, MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS)
  };
}

/** By ID or name; unknown or empty falls back to the default workflow. */
export function findComfyPreset(settings: ComfySettings, key?: string) {
  const wanted = (key || "").trim();
  const lower = wanted.toLocaleLowerCase();
  return (wanted && settings.comfyWorkflows.find((item) => item.id === wanted || item.name.toLocaleLowerCase() === lower))
    || settings.comfyWorkflows.find((item) => item.id === settings.comfyDefaultWorkflowId)
    || settings.comfyWorkflows[0];
}

/** Put an API path under the configured base, keeping a base path such as /comfy. */
function comfyEndpoint(base: string, path: string) {
  const root = assertNovelEndpoint(base);
  const [pathname, query] = path.split("?");
  root.pathname = `${root.pathname.replace(/\/$/, "")}/${pathname}`;
  root.search = query || "";
  return root;
}

async function comfyFetch(base: string, path: string, signal: AbortSignal, init?: RequestInit) {
  const response = await fetch(comfyEndpoint(base, path), { ...init, signal, redirect: "error" });
  if (!response.ok) throw new Error(`ComfyUI request failed (${response.status})`);
  return response;
}

/** Queue one patched workflow and return its prompt ID. */
export async function submitComfyJob(base: string, graph: Record<string, unknown>, clientId: string, signal: AbortSignal) {
  const accepted = record(await (await comfyFetch(base, "prompt", signal, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: graph, client_id: clientId }) })).json());
  const promptId = text(accepted.prompt_id, 200);
  if (!promptId || accepted.error || Object.keys(record(accepted.node_errors)).length) throw new Error("ComfyUI rejected the workflow; check its models and nodes");
  return promptId;
}

/** One pass over the job outputs, preferring the final SaveImage over preview nodes. */
function pickComfyImage(outputs: unknown, saveImageIds: Set<string>) {
  let fallback: Record<string, unknown> | undefined;
  for (const [id, output] of Object.entries(record(outputs))) {
    const images = record(output).images;
    if (!Array.isArray(images) || !images.length) continue;
    if (saveImageIds.has(id)) return record(images[0]);
    fallback ||= record(images[0]);
  }
  return fallback;
}

/** Wait for a queued job and download its first image, preferring SaveImage over previews. */
export async function fetchComfyImage(base: string, promptId: string, graph: Record<string, unknown>, signal: AbortSignal) {
  const saveImageIds = new Set(Object.keys(graph).filter((id) => record(graph[id]).class_type === "SaveImage"));
  let image: Record<string, unknown> | undefined;
  for (let attempt = 0; attempt < 600; attempt++) {
    signal.throwIfAborted();
    const history = record(await (await comfyFetch(base, `history/${encodeURIComponent(promptId)}`, signal)).json());
    const job = record(history[promptId]); const status = record(job.status);
    if (status.status_str === "error") throw new Error("ComfyUI image job failed");
    image = pickComfyImage(job.outputs, saveImageIds);
    if (image) break;
    if (status.completed === true) throw new Error("Workflow finished without an image output");
    await pause(2000, undefined, { signal });
  }
  if (!image) throw new Error("ComfyUI image timed out after 20 minutes");
  const query = new URLSearchParams({ filename: text(image.filename, 500), subfolder: text(image.subfolder, 500), type: image.type === "temp" ? "temp" : "output" });
  const response = await comfyFetch(base, `view?${query}`, signal);
  const mime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<string, string>)[mime];
  if (!ext) throw new Error("ComfyUI returned an unsupported image type");
  const reader = response.body?.getReader(); if (!reader) throw new Error("Empty image response");
  const chunks: Uint8Array[] = []; let bytes = 0;
  try { while (true) { const part = await reader.read(); if (part.done) break; bytes += part.value.length; if (bytes > 20 * 1024 * 1024) throw new Error("Image exceeds 20 MB"); chunks.push(part.value); } }
  finally { await reader.cancel().catch(() => {}); }
  if (!bytes) throw new Error("Empty image response");
  return { data: Buffer.concat(chunks), ext };
}

/** Save into uploads and return the app URL. */
export async function storeComfyImage(data: Buffer, ext: string, prefix: string) {
  const name = `${prefix}-${randomUUID()}.${ext}`;
  await mkdir(UPLOADS_DIR, { recursive: true }); await writeFile(join(UPLOADS_DIR, name), data);
  return `/api/uploads/${name}`;
}

/** Contact the server and dry-run the workflow without queueing any job. */
export async function checkComfyWorkflow(base: string, workflow: Record<string, unknown> | null, options: ComfyPatchOptions, signal: AbortSignal, missing = "Import a ComfyUI API workflow first"): Promise<ComfyCheckResult> {
  const result: ComfyCheckResult = { reachable: false, workflowOk: false };
  try {
    const response = await fetch(comfyEndpoint(base, "system_stats"), { signal, redirect: "error" });
    result.reachable = response.ok;
    if (!response.ok) result.error = `ComfyUI answered ${response.status}`;
  } catch (error) { result.error = error instanceof Error ? error.message.slice(0, 300) : "ComfyUI is unreachable"; }
  if (!workflow) return { ...result, error: result.error || missing };
  try {
    const marker = "__vellium_check__";
    const graph = patchComfyWorkflow(workflow, options, marker, 1);
    result.positiveNode = Object.entries(graph).find(([, node]) => hasComfyText(record(node).inputs, marker))?.[0];
    const negative = options.negativeNode && hasComfyText(record(graph[options.negativeNode]).inputs) ? options.negativeNode : undefined;
    if (negative) result.negativeNode = negative;
    result.workflowOk = true;
  } catch (error) { result.error = result.error || (error instanceof Error ? error.message.slice(0, 300) : "Workflow is not usable"); }
  return result;
}
