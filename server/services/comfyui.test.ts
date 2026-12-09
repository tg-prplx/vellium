import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as ComfyUI from "./comfyui.js";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
type Reply = { status?: number; type?: string; body?: string | Buffer };

describe.sequential("ComfyUI transport", () => {
  const requests: string[] = [];
  let root = "";
  let previousDataDir: string | undefined;
  let mock: Server;
  let endpoint = "";
  let comfy!: typeof ComfyUI;
  let reply: (url: URL) => Reply = () => ({ status: 404 });

  beforeAll(async () => {
    previousDataDir = process.env.SLV_DATA_DIR;
    root = mkdtempSync(join(tmpdir(), "vellium-comfy-"));
    // comfyui.ts reads UPLOADS_DIR and the endpoint gate from the data dir at
    // load time, so the isolated root must be set before the import.
    process.env.SLV_DATA_DIR = root;
    vi.resetModules();
    comfy = await import("./comfyui.js");
    mock = createServer((request, response) => {
      const url = new URL(request.url || "/", "http://127.0.0.1");
      requests.push(`${request.method || "GET"} ${url.pathname}${url.search}`);
      const result = reply(url);
      response.statusCode = result.status ?? 200;
      if (result.type) response.setHeader("Content-Type", result.type);
      if (result.body === undefined) response.end();
      else response.end(result.body);
    });
    // Node 20 is supported, so keep the callback form rather than Promise.withResolvers.
    await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
    endpoint = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => { mock.closeAllConnections(); mock.close(() => resolve()); });
    if (previousDataDir === undefined) delete process.env.SLV_DATA_DIR;
    else process.env.SLV_DATA_DIR = previousDataDir;
    rmSync(root, { recursive: true, force: true });
  });

  it("prefers the SaveImage output over previews and downloads its file", async () => {
    let view = "";
    reply = (url) => {
      if (url.pathname === "/history/job-1") return { body: JSON.stringify({
        "job-1": { status: { status_str: "success", completed: true }, outputs: {
          "9": { images: [{ filename: "preview.png", subfolder: "", type: "temp" }] },
          "10": { images: [{ filename: "final.png", subfolder: "scene", type: "output" }] }
        } }
      }) };
      if (url.pathname === "/view") { view = url.search; return { type: "image/png", body: PNG }; }
      return { status: 404 };
    };
    const graph = { "9": { class_type: "PreviewImage", inputs: {} }, "10": { class_type: "SaveImage", inputs: {} } };
    await expect(comfy.fetchComfyImage(endpoint, "job-1", graph, new AbortController().signal)).resolves.toEqual({ data: PNG, ext: "png" });
    const query = new URLSearchParams(view);
    expect(query.get("filename")).toBe("final.png");
    expect(query.get("subfolder")).toBe("scene");
    expect(query.get("type")).toBe("output");
  });

  it("rejects an empty image body instead of treating it as an image", async () => {
    reply = (url) => {
      if (url.pathname === "/history/job-2") return { body: JSON.stringify({
        "job-2": { status: { completed: true }, outputs: { "10": { images: [{ filename: "empty.png", type: "output" }] } } }
      }) };
      if (url.pathname === "/view") return { type: "image/png" };
      return { status: 404 };
    };
    await expect(comfy.fetchComfyImage(endpoint, "job-2", { "10": { class_type: "SaveImage", inputs: {} } }, new AbortController().signal)).rejects.toThrow("Empty image response");
  });

  it("propagates abort while waiting for a queued job", async () => {
    let historySeen!: () => void;
    const seen = new Promise<void>((resolve) => { historySeen = resolve; });
    reply = (url) => {
      if (url.pathname !== "/history/job-3") return { status: 404 };
      historySeen();
      return { body: "{}" };
    };
    const controller = new AbortController();
    const pending = expect(comfy.fetchComfyImage(endpoint, "job-3", {}, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await seen;
    controller.abort();
    await pending;
  });

  it("reports a completed job that has no image output", async () => {
    reply = (url) => url.pathname === "/history/job-4" ? { body: JSON.stringify({
      "job-4": { status: { status_str: "success", completed: true }, outputs: {} }
    }) } : { status: 404 };
    await expect(comfy.fetchComfyImage(endpoint, "job-4", {}, new AbortController().signal)).rejects.toThrow("finished without an image output");
  });

  it("reports ComfyUI HTTP failures", async () => {
    reply = () => ({ status: 503 });
    await expect(comfy.fetchComfyImage(endpoint, "job-5", {}, new AbortController().signal)).rejects.toThrow("ComfyUI request failed (503)");
  });

  it("checks a base path and reports the SDXL positive node without queueing a job", async () => {
    requests.length = 0;
    reply = (url) => url.pathname === "/comfy/system_stats" ? { body: "{}" } : { status: 404 };
    const workflow = {
      "1": { class_type: "CLIPTextEncodeSDXL", inputs: { text_g: "g", text_l: "l" } },
      "2": { class_type: "CLIPTextEncodeSDXL", inputs: { text_g: "ng", text_l: "nl" } },
      "3": { class_type: "KSampler", inputs: { positive: ["1", 0], negative: ["2", 0], seed: 1 } }
    };
    await expect(comfy.checkComfyWorkflow(`${endpoint}/comfy`, workflow, {}, new AbortController().signal, "missing workflow"))
      .resolves.toEqual({ reachable: true, workflowOk: true, positiveNode: "1" });
    expect(requests).toEqual(["GET /comfy/system_stats"]);
  });
});
