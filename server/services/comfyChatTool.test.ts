import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UPLOADS_DIR } from "../db.js";
import { COMFY_CHAT_TOOL_NAME, comfyChatTool } from "./comfyChatTool.js";
import { normalizeComfySettings } from "./comfyui.js";
import { MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS } from "../../src/shared/types/comfy.js";

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const workflow = (steps: number) => ({ "1": { class_type: "CLIPTextEncode", inputs: { text: "" } }, "2": { class_type: "CLIPTextEncode", inputs: { text: "workflow negative" } }, "3": { class_type: "EmptyLatentImage", inputs: { width: 512, height: 768 } }, "4": { class_type: "KSampler", inputs: { positive: ["1", 0], negative: ["2", 0], latent_image: ["3", 0], seed: 1, steps } } });

describe("built-in ComfyUI chat tool", () => {
  let mock: Server, endpoint: string;
  const submitted: Graph[] = [];
  beforeAll(async () => {
    mock = createServer(async (request, response) => {
      let raw = ""; for await (const part of request) raw += part;
      const url = request.url || "";
      if (url === "/prompt") { submitted.push(JSON.parse(raw).prompt); response.end(JSON.stringify({ prompt_id: `job-${submitted.length}` })); return; }
      if (url.startsWith("/history/")) { const id = url.split("/").at(-1)!; response.end(JSON.stringify({ [id]: { outputs: { "9": { images: [{ filename: "a.png", subfolder: "", type: "output" }] } } } })); return; }
      if (url.startsWith("/view?")) { response.setHeader("Content-Type", "image/png"); response.end(PNG); return; }
      response.statusCode = 404; response.end("{}");
    });
    await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
    endpoint = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => { mock.closeAllConnections(); mock.close(() => resolve()); }));
  const settings = () => ({ comfyUrl: endpoint, comfyChatToolEnabled: true, comfyDefaultWorkflowId: "b",
    comfyWorkflows: [{ id: "a", name: "Anime", description: "anime tags", workflow: workflow(20) }, { id: "b", name: "Photo", workflow: workflow(30) }] });

  it("is offered only when switched on and a workflow exists", () => {
    expect(comfyChatTool({ ...settings(), comfyChatToolEnabled: false })).toBeNull();
    expect(comfyChatTool({ ...settings(), comfyWorkflows: [] })).toBeNull();
    const tool = comfyChatTool(settings())!;
    expect(tool.definition.function.name).toBe(COMFY_CHAT_TOOL_NAME);
    expect(tool.definition.function.description).toContain('"Photo" (default)');
    expect(tool.definition.function.parameters).toMatchObject({ properties: { workflow: { enum: ["Anime", "Photo"] } }, required: ["prompt"] });
  });

  it("uses the user's tool description and still appends the workflow list", () => {
    const builtIn = comfyChatTool(settings())!.definition.function.description;
    expect(builtIn).toMatch(/^Draw an image with the user's ComfyUI and show it in the chat\. Workflows: /);
    expect(comfyChatTool({ ...settings(), comfyChatToolDescription: "   " })!.definition.function.description).toBe(builtIn);
    const custom = comfyChatTool({ ...settings(), comfyChatToolDescription: "  Only draw when the user asks for a picture. Use danbooru tags.  " })!;
    expect(custom.definition.function.description).toBe(
      'Only draw when the user asks for a picture. Use danbooru tags. Workflows: "Anime": anime tags; "Photo" (default)'
    );
  });

  it("bounds a malformed or oversized tool description at the settings boundary", () => {
    expect(normalizeComfySettings({ comfyChatToolDescription: 42 }).comfyChatToolDescription).toBe("");
    expect(normalizeComfySettings({}).comfyChatToolDescription).toBe("");
    const long = normalizeComfySettings({ comfyChatToolDescription: "x".repeat(MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS + 50) });
    expect(long.comfyChatToolDescription).toHaveLength(MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS);
    const tool = comfyChatTool({ ...settings(), comfyChatToolDescription: "y".repeat(5000) })!;
    expect(tool.definition.function.description.length).toBeLessThanOrEqual(1000);
    expect(tool.definition.function.description).toContain(" Workflows: ");
  });

  it("renders with the chosen workflow, stores the image and returns it as media", async () => {
    const tool = comfyChatTool(settings())!;
    const result = await tool.execute(JSON.stringify({ prompt: "1girl, rain", workflow: "anime", width: 1001, height: 600, seed: 5, negative_prompt: "blurry" }), new AbortController().signal);
    const graph = submitted.at(-1)!;
    expect(graph["4"].inputs).toMatchObject({ steps: 20, seed: 5 });
    expect(graph["1"].inputs.text).toBe("1girl, rain");
    expect(graph["2"].inputs.text).toBe("blurry");
    expect(graph["3"].inputs).toEqual({ width: 1000, height: 600 });
    const trace = JSON.parse(result.traceText);
    expect(trace).toMatchObject({ kind: "vellium_media_result", media: [{ type: "image" }] });
    const url: string = trace.media[0].url;
    expect(trace.media[0].markdown).toBe(`![1girl, rain](${url})`);
    expect(await readFile(join(UPLOADS_DIR, url.replace("/api/uploads/", "")))).toEqual(PNG);
    expect(result.modelText).toContain("Anime");
  });

  it("falls back to the default workflow, keeps its size and negative text, and reports bad input to the model", async () => {
    const tool = comfyChatTool(settings())!;
    await tool.execute(JSON.stringify({ prompt: "harbour at dusk", workflow: "missing" }));
    const graph = submitted.at(-1)!;
    expect(graph["4"].inputs.steps).toBe(30);
    expect(graph["3"].inputs).toEqual({ width: 512, height: 768 });
    expect(graph["2"].inputs.text).toBe("workflow negative");
    const before = submitted.length;
    expect((await tool.execute("{\"prompt\":\"  \"}")).modelText).toContain("prompt is required");
    expect((await tool.execute("not json")).modelText).toContain("parsing error");
    expect(submitted.length).toBe(before);
  });
});
