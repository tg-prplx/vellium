const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** String prompt inputs of the built-in ComfyUI text encoders: CLIPTextEncode,
 * CLIPTextEncodeSDXL (`text_g`/`text_l`) and CLIPTextEncodeFlux (`clip_l`/`t5xxl`). */
const COMFY_TEXT_INPUTS = ["text", "text_g", "text_l", "clip_l", "t5xxl"] as const;

/** Whether a node accepts a prompt in one of its own string text inputs. */
export function hasComfyText(inputs: unknown, match?: string) {
  const fields = record(inputs);
  return COMFY_TEXT_INPUTS.some((key) => typeof fields[key] === "string" && (match === undefined || fields[key] === match));
}

function setComfyText(inputs: Record<string, unknown>, value: string) {
  for (const key of COMFY_TEXT_INPUTS) if (typeof inputs[key] === "string") inputs[key] = value;
}

/** What a caller may change in an imported workflow. Without a size the
 * workflow keeps its own latent resolution. */
export interface ComfyPatchOptions {
  positiveNode?: string; negativeNode?: string;
  overrideWorkflowNegative?: boolean; negativePrompt?: string;
  width?: number; height?: number;
}

/** `size` overrides the configured image size, e.g. portrait sprites. */
export function patchComfyWorkflow(workflow: Record<string, unknown>, config: ComfyPatchOptions, prompt: string, seed: number, size?: { width: number; height: number }) {
  const graph = structuredClone(workflow);
  if (graph.nodes || !Object.keys(graph).length) throw new Error("Import a ComfyUI workflow in API format");
  const entries = Object.entries(graph).map(([id, value]) => [id, record(value)] as const);
  const sampler = entries.find(([, n]) => ["KSampler","KSamplerAdvanced","SamplerCustom","SamplerCustomAdvanced"].includes(String(n.class_type)));
  function findText(id: unknown, seen = new Set<string>()): string | undefined {
    if (typeof id !== "string" && typeof id !== "number") return;
    const key = String(id); if (seen.has(key)) return; seen.add(key);
    const inputs = record(record(graph[key]).inputs);
    if (hasComfyText(inputs)) return key;
    for (const value of Object.values(inputs)) if (Array.isArray(value)) { const found = findText(value[0], seen); if (found) return found; }
  }
  const samplerInputs = record(sampler?.[1].inputs);
  const guider=record(record(graph[String(Array.isArray(samplerInputs.guider)?samplerInputs.guider[0]:"")]).inputs);
  const positiveLink=samplerInputs.positive ?? guider.positive ?? guider.conditioning;
  const negativeLink=samplerInputs.negative ?? guider.negative;
  const positive = config.positiveNode || findText(Array.isArray(positiveLink) ? positiveLink[0] : null);
  // A negative derived from the positive conditioning (e.g. ConditioningZeroOut)
  // is valid. Resolve it only when it is written so it is not mistaken for an
  // overlapping text-node configuration.
  const negative = config.negativeNode || (config.overrideWorkflowNegative ? findText(Array.isArray(negativeLink) ? negativeLink[0] : null) : undefined);
  if (!positive) throw new Error("Positive text node not found; set its ID");
  const positiveInputs = record(record(graph[positive]).inputs);
  if (!hasComfyText(positiveInputs)) throw new Error("Positive text node not found; set its ID");
  if (negative && positive === negative) throw new Error("Positive and negative nodes must be different");
  setComfyText(positiveInputs, prompt);
  if (negative && config.overrideWorkflowNegative) {
    const negativeInputs = record(record(graph[negative]).inputs);
    if (!hasComfyText(negativeInputs)) throw new Error("Negative text node not found");
    setComfyText(negativeInputs, config.negativePrompt ?? "");
  }
  const latentIds=new Set<string>();
  function findLatent(id:unknown,seen=new Set<string>()) {
    const key=String(id);if(seen.has(key))return;seen.add(key);
    const node=record(graph[key]);
    if(/^Empty.*Latent/.test(String(node.class_type||""))) {latentIds.add(key);return;}
    for(const link of Object.values(record(node.inputs)))if(Array.isArray(link))findLatent(link[0],seen);
  }
  if(Array.isArray(samplerInputs.latent_image))findLatent(samplerInputs.latent_image[0]);
  else {
    // Only an unconnected latent has no branch to inspect; an img2img VAEEncode
    // must not be resized through an unrelated Empty*Latent elsewhere in the graph.
    const first=entries.find(([,n])=>/^Empty.*Latent/.test(String(n.class_type||"")));if(first)latentIds.add(first[0]);
  }
  const noiseId=Array.isArray(samplerInputs.noise)?String(samplerInputs.noise[0]):"";
  const width = size?.width ?? config.width, height = size?.height ?? config.height;
  for (const [id, node] of entries) {
    const inputs = record(node.inputs);
    if(id===sampler?.[0]) {if("seed" in inputs)inputs.seed=seed;if("noise_seed" in inputs)inputs.noise_seed=seed;}
    if(id===noiseId && node.class_type==="RandomNoise" && "noise_seed" in inputs)inputs.noise_seed=seed;
    if(latentIds.has(id) && width && height) {inputs.width=width;inputs.height=height;}
  }
  return graph;
}
