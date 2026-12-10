import { describe, expect, it } from "vitest";
import type { CeSessionOverview } from "../../shared/types/characterEngine";
import { engineChatStatus } from "./engineStatus";

const overview = (patch: Partial<CeSessionOverview> = {}, session: Partial<CeSessionOverview["session"]> = {}) => ({
  chatId: "c", branchId: "b", globalEnabled: true, chatMode: "rp", pausedFor: null, runInLightRp: false, mode: "balanced",
  modelAvailable: true, pendingMessages: 0, characters: [], activeJob: null,
  session: { chatId: "c", enabled: true, mode: null, lightRp: null, subsystems: {}, absentCharacterIds: [], frozen: {}, updatedAt: null, ...session },
  ...patch
}) as CeSessionOverview;

describe("engineChatStatus", () => {
  it("stays hidden until the engine is on globally, and always in Pure Chat", () => {
    expect(engineChatStatus(null, "rp").kind).toBe("hidden");
    expect(engineChatStatus(overview({ globalEnabled: false }), "rp").kind).toBe("hidden");
    expect(engineChatStatus(overview(), "pure_chat").kind).toBe("hidden");
  });

  it("pauses in Light RP unless the chat or global setting allows it", () => {
    expect(engineChatStatus(overview(), "light_rp")).toEqual({ kind: "paused", reason: "light_rp" });
    expect(engineChatStatus(overview({ runInLightRp: true }), "light_rp").kind).toBe("on");
    expect(engineChatStatus(overview(), "rp").kind).toBe("on");
  });

  it("reports off, missing model and running analysis", () => {
    expect(engineChatStatus(overview({}, { enabled: false }), "rp").kind).toBe("off");
    expect(engineChatStatus(overview({ modelAvailable: false }), "rp").kind).toBe("noModel");
    expect(engineChatStatus(overview({ activeJob: { id: "r" } as CeSessionOverview["activeJob"] }), "rp").kind).toBe("working");
  });
});
