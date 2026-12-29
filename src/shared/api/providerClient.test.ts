import { beforeEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patchReq: vi.fn(), put: vi.fn(), del: vi.fn() }));

vi.mock("./core", () => core);

import { providerClient } from "./providerClient";

const profile = { id: "trace-engine", name: "Trace Engine", proxyUrl: null, fullLocalOnly: true, providerType: "openai" as const };

describe("providerConnectTraceEngine", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the code, then finishes with the same connection", async () => {
    core.post.mockResolvedValueOnce({ connectionId: "c1", userCode: "ABCD-EFGH" }).mockResolvedValueOnce({ id: profile.id });
    const onCode = vi.fn();
    const { signal } = new AbortController();
    await providerClient.providerConnectTraceEngine(profile, { signal, onCode });
    expect(onCode).toHaveBeenCalledWith("ABCD-EFGH");
    expect(core.post).toHaveBeenLastCalledWith("/providers/trace-engine/finish", { connectionId: "c1", profile }, { signal });
  });

  it("never asks to save when closed before the code arrives", async () => {
    const attempt = new AbortController();
    core.post.mockImplementationOnce(async () => {
      attempt.abort();
      return { connectionId: "c1", userCode: "ABCD-EFGH" };
    });
    const onCode = vi.fn();
    await expect(providerClient.providerConnectTraceEngine(profile, { signal: attempt.signal, onCode })).rejects.toThrow();
    expect(onCode).not.toHaveBeenCalled();
    expect(core.post).toHaveBeenCalledTimes(1);
  });
});
