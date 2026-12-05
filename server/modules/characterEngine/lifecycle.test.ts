import { describe, expect, it } from "vitest";
import { acquireHelperSlot, beginForegroundGeneration, invalidateEngineWork, registerEngineWork, waitForForeground } from "./lifecycle.js";

describe.sequential("Character Engine work lifecycle", () => {
  it("invalidates matching branch work permanently without cancelling another branch", () => {
    const old = registerEngineWork({ chatId: "chat", branchId: "old" });
    const other = registerEngineWork({ chatId: "chat", branchId: "other" });
    try {
      invalidateEngineWork({ chatId: "chat", branchId: "old" });
      const replacement = registerEngineWork({ chatId: "chat", branchId: "old" });
      try {
        expect(old.isCurrent()).toBe(false);
        expect(replacement.isCurrent()).toBe(true);
        expect(other.isCurrent()).toBe(true);
        invalidateEngineWork();
        expect(replacement.isCurrent()).toBe(false);
        expect(old.isCurrent()).toBe(false);
      } finally { replacement.finish(); }
    } finally { old.finish(); other.finish(); }
  });

  it("cancels a branch-wide batch when any of its character profiles changes", () => {
    const batch = registerEngineWork({ chatId: "chat", branchId: "branch" });
    try {
      invalidateEngineWork({ characterId: "participant" });
      expect(batch.signal.aborted).toBe(true);
    } finally { batch.finish(); }
  });

  it("cancels a queued helper promptly without allowing the next helper to overlap its predecessor", async () => {
    const releaseFirst = await acquireHelperSlot(new AbortController().signal);
    const cancelled = new AbortController();
    const second = acquireHelperSlot(cancelled.signal);
    let thirdAcquired = false;
    const third = acquireHelperSlot(new AbortController().signal).then((release) => { thirdAcquired = true; return release; });
    try {
      cancelled.abort();
      await expect(second).rejects.toMatchObject({ name: "AbortError" });
      expect(thirdAcquired).toBe(false);
    } finally { releaseFirst(); }
    const releaseThird = await third;
    expect(thirdAcquired).toBe(true);
    releaseThird();
  });

  it("waits for aborted background work to settle before admitting primary generation", async () => {
    const background = registerEngineWork({ chatId: "chat", branchId: "branch" });
    let admitted = false;
    const primary = beginForegroundGeneration().then((finish) => { admitted = true; return finish; });
    expect(background.signal.aborted).toBe(true);
    await Promise.resolve();
    expect(admitted).toBe(false);
    background.finish();
    const finish = await primary;
    try {
      const waiting = new AbortController();
      let idle = false;
      const pending = waitForForeground(waiting.signal).then(() => { idle = true; });
      await Promise.resolve();
      expect(idle).toBe(false);
      finish();
      await pending;
      expect(idle).toBe(true);
    } finally { finish(); }
  });

  it("aborts a background job waiting behind primary inference without waiting for that inference", async () => {
    const finish = await beginForegroundGeneration();
    const controller = new AbortController();
    try {
      const pending = waitForForeground(controller.signal);
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    } finally { finish(); }
  });

  it("honors a signal that was aborted before work registration or lane acquisition", async () => {
    const controller = new AbortController();
    controller.abort();
    const entry = registerEngineWork({ chatId: "chat" }, controller.signal);
    try {
      expect(entry.isCurrent()).toBe(false);
      await expect(acquireHelperSlot(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
      await expect(waitForForeground(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    } finally { entry.finish(); }
  });
});
