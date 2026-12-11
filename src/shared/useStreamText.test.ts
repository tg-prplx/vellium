import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStreamBuffer } from "./useStreamText";

describe("desktop stream buffer", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("joins subword tokens without exposing half a Markdown word", () => {
    const values: string[] = [];
    const buffer = createStreamBuffer(text => values.push(text));
    buffer.update("Один **д", true);
    vi.advanceTimersByTime(35);
    expect(values).toEqual(["Один "]);
    buffer.update(value => value + "ва** ", true);
    buffer.update(value => value + "три ", true);
    vi.advanceTimersByTime(30);
    expect(values).toEqual(["Один ", "Один **два** три "]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps whitespace-only packets and split line endings intact at every publication", () => {
    const values: string[] = [];
    const buffer = createStreamBuffer(text => values.push(text));
    const pieces = ["Она", "  ", "*сказала*", ":", "\r", "\n", "—", " ", "Привет", "\n\n", "Уже здесь."];
    for (const piece of pieces) {
      buffer.update(current => current + piece, true);
      vi.advanceTimersByTime(45);
    }
    vi.runAllTimers();
    const expected = pieces.join("");
    expect(values.every(value => expected.startsWith(value))).toBe(true);
    expect(values[values.length - 1]).toBe(expected);
  });

  it("cannot starve a long word and flushes on a pause", () => {
    const values: string[] = [];
    const buffer = createStreamBuffer(text => values.push(text));
    for (let i = 0; i < 10; i++) {
      buffer.update(value => value + "а", true);
      vi.advanceTimersByTime(17);
    }
    expect(values).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(values[values.length - 1]).toBe("а".repeat(10));
  });

  it("clears immediately on stop, unmount or a switch to an unpaced mode", () => {
    const values: string[] = [];
    const buffer = createStreamBuffer(text => values.push(text));
    buffer.update("old", true);
    buffer.update("", true);
    buffer.update("new", false);
    buffer.update("new stale", true);
    buffer.cancel();
    vi.runAllTimers();
    expect(values).toEqual(["", "new"]);
  });
});
