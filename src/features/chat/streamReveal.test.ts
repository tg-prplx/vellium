import { describe, expect, it } from "vitest";
import { nextRevealRuns, REVEAL_MS } from "./streamReveal";

describe("word morph timing", () => {
  it("uses whole words and ignores whitespace added by the renderer", () => {
    const text = "Снова у маяка.\n\nЖдём 👩🏽‍🚀\n";
    const runs = nextRevealRuns([], "", text, 0);
    expect(runs.map(run => text.slice(run.start, run.end))).toEqual(["Снова", "у", "маяка.", "Ждём", "👩🏽‍🚀"]);
    expect(nextRevealRuns(runs, text.trimEnd(), text, 90)).toEqual(runs);
  });

  it("extends a partial word without restarting its clock or replaying settled words", () => {
    const first = nextRevealRuns([], "", "При", 10);
    const second = nextRevealRuns(first, "При", "Привет 🌙", 80);
    expect(second[0]).toEqual({ start: 0, end: 6, time: 10 });
    expect(second[1]).toEqual({ start: 7, end: 9, time: 80 });
    expect(nextRevealRuns(second, "Привет 🌙", "Привет 🌙!", REVEAL_MS + 81)).toEqual([]);
  });

  it("keeps a single ordered timeline when several packets arrive before the first frame", () => {
    const first = nextRevealRuns([], "", "один два три", 0);
    const next = nextRevealRuns(first, "один два три", "один два три четыре пять шесть семь", 8);
    expect(next).toHaveLength(7);
    expect(next[0]).toEqual(first[0]);
    expect(next[1].time).toBeLessThanOrEqual(first[1].time);
    for (let i = 1; i < next.length; i++) expect(next[i].time).toBeGreaterThan(next[i - 1].time);
    expect(next[next.length - 1].time).toBeLessThanOrEqual(183);
  });

  it("does not flash the answer again on Markdown reflow", () => {
    expect(nextRevealRuns([], "**bold**", "bold", 20)).toEqual([]);
    expect(nextRevealRuns([], "bold", "bold\n", 20)).toEqual([]);
  });

  it("discards shifted word ranges when emphasis closes without replaying the prefix", () => {
    const first = "Она **видела";
    const next = "Она видела  свет за окном";
    const runs = nextRevealRuns([], "", first, 0);
    const updated = nextRevealRuns(runs, first, next, 65);
    expect(updated[0]).toEqual(runs[0]);
    expect(updated.map(run => next.slice(run.start, run.end))).toEqual(["Она", "свет", "за", "окном"]);
  });

  it("does not reuse a range across a newline after Markdown reflows", () => {
    const first = "*раз";
    const runs = nextRevealRuns([], "", first, 0);
    expect(nextRevealRuns(runs, first, "раз\nдва", 60)).toEqual([{ start: 4, end: 7, time: 60 }]);
  });

  it("bounds the queue for a large burst, even in text without spaces", () => {
    for (const text of ["сцена ".repeat(10000).trim(), "日本語の文章です".repeat(300)]) {
      const runs = nextRevealRuns([], "", text, 0);
      expect(runs.length).toBeLessThanOrEqual(24);
      expect(runs[runs.length - 1].end).toBe(text.length);
      expect(runs[runs.length - 1].time).toBeLessThanOrEqual(175);
    }
  });
});
