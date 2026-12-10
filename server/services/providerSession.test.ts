import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { fetchProviderResponse } from "./providerHttp.js";
import { applyProviderIdentityHeaders, isOpenCodeGoUrl, VELLIUM_USER_AGENT, withProviderSession } from "./providerSession.js";

const GO = "https://opencode.ai/inference/go/v1/chat/completions";
const session = (url = GO) => applyProviderIdentityHeaders(url, new Headers()).get("x-opencode-session");

describe("provider session headers", () => {
  it("recognizes only OpenCode Go endpoints", () => {
    expect(isOpenCodeGoUrl(GO)).toBe(true);
    expect(isOpenCodeGoUrl("https://opencode.ai/inference/go")).toBe(true);
    expect(isOpenCodeGoUrl("https://opencode.ai/inference/openai/v1/chat/completions")).toBe(false);
    expect(isOpenCodeGoUrl("https://opencode.ai.evil.test/inference/go/v1")).toBe(false);
    expect(isOpenCodeGoUrl("https://api.openai.com/v1/chat/completions")).toBe(false);
    expect(isOpenCodeGoUrl("not a url")).toBe(false);
  });

  it("sends a stable per-conversation session and a Vellium user agent to OpenCode Go only", () => {
    const headers = applyProviderIdentityHeaders(GO, new Headers());
    expect(headers.get("User-Agent")).toBe(VELLIUM_USER_AGENT);
    expect(headers.get("x-opencode-session")).toMatch(/^[0-9a-f]{32}$/);

    const chatA = withProviderSession("chat:a:main", () => session());
    expect(withProviderSession("chat:a:main", () => session())).toBe(chatA);
    expect(withProviderSession("chat:b:main", () => session())).not.toBe(chatA);
    expect(chatA).not.toContain("chat");

    const other = applyProviderIdentityHeaders("https://api.openai.com/v1/chat/completions", new Headers());
    expect(other.has("x-opencode-session")).toBe(false);
    expect(other.has("User-Agent")).toBe(false);
  });

  it("keeps caller-provided values", () => {
    const headers = applyProviderIdentityHeaders(GO, new Headers({ "x-opencode-session": "mine", "User-Agent": "custom/1" }));
    expect(headers.get("x-opencode-session")).toBe("mine");
    expect(headers.get("User-Agent")).toBe("custom/1");
  });

  it("keeps the scope across awaits inside fetchProviderResponse", async () => {
    const server = createServer((req, res) => { res.end(JSON.stringify(req.headers)); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const realFetch = globalThis.fetch;
    // Route the OpenCode Go URL to the local server so no real network call is made.
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
      realFetch(String(input).replace("https://opencode.ai", `http://127.0.0.1:${port}`), init));
    try {
      const expected = withProviderSession("chat:x:main", () => session());
      const seen = await withProviderSession("chat:x:main", async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return (await fetchProviderResponse(GO, { method: "POST", body: "{}" })).json();
      });
      expect(seen["x-opencode-session"]).toBe(expected);
      expect(seen["user-agent"]).toBe(VELLIUM_USER_AGENT);
    } finally {
      spy.mockRestore();
      server.close();
    }
  });
});
