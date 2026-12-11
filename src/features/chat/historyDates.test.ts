import { afterEach, describe, expect, it, vi } from "vitest";
import { historyDates, prepareHistoryDates } from "./historyDates";

describe("desktop history dates", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("reuses the idle formatters across history and search mounts", () => {
    let run = () => {};
    const requestIdleCallback = vi.fn(callback => { run = callback; return 42; });
    vi.stubGlobal("window", { requestIdleCallback });
    prepareHistoryDates("ru");
    run();
    expect(prepareHistoryDates("ru")).toBeUndefined();
    expect(requestIdleCallback).toHaveBeenCalledOnce();
    expect(historyDates("ru")).toBe(historyDates("ru"));
    expect(historyDates("ru").tooltip.format(0)).toEqual(new Date(0).toLocaleString("ru"));
  });

  it("cancels pending work on exit and supports opening before idle", () => {
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal("window", { requestIdleCallback: () => 4, cancelIdleCallback });
    const cancel = prepareHistoryDates("ja");
    const dates = historyDates("ja");
    cancel?.();
    expect(cancelIdleCallback).toHaveBeenCalledWith(4);
    expect(historyDates("ja")).toBe(dates);
  });
});
