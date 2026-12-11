import { describe, expect, it } from "vitest";
import { layoutDelta } from "./LayoutMotion";

describe("desktop layout motion", () => {
  it("preserves both edges of a docking composer at browser zoom", () => {
    const start = { x: 120, y: 200, width: 600 };
    const end = { x: 30, y: 500, width: 900 };
    expect(layoutDelta(start, end, 1.5, true)).toEqual({ x: -40, y: -200, scale: 2 / 3 });
  });

  it("resumes a reversed move from its visible position without scaling text", () => {
    expect(layoutDelta({ x: 90, y: 50, width: 160 }, { x: 100, y: 50, width: 100 }, 1, false))
      .toEqual({ x: -10, y: 0, scale: 1 });
  });
});
