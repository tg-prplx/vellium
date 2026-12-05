import { describe, expect, it } from "vitest";
import { clipTourRect, placeTourCard, type TourRect } from "./tourPlacement";

const area = { top: 76, left: 0, right: 1440, bottom: 900 };
const options = { preferredWidth: 420, minWidth: 300, height: 300 };

function overlaps(a: TourRect, b: TourRect) {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

describe("placeTourCard", () => {
  it("centers the card when there is no target", () => {
    const placement = placeTourCard(null, area, options);
    expect(placement.side).toBe("center");
    expect(placement.left).toBe(510);
  });

  it("puts the card beside a tall sidebar instead of over its top", () => {
    const sidebar = { top: 84, left: 6, width: 310, height: 810 };
    const placement = placeTourCard(sidebar, area, options);
    expect(placement.side).toBe("right");
    expect(overlaps({ ...placement, height: options.height }, sidebar)).toBe(false);
  });

  it("narrows the card to fit beside a centered element", () => {
    const composer = { top: 520, left: 370, width: 760, height: 150 };
    const placement = placeTourCard(composer, area, options);
    expect(placement.side).toBe("left");
    expect(placement.width).toBeGreaterThanOrEqual(300);
    expect(placement.width).toBeLessThan(420);
    expect(overlaps({ ...placement, height: options.height }, composer)).toBe(false);
  });

  it("goes below a wide section when the sides are full", () => {
    const section = { top: 165, left: 288, width: 1116, height: 167 };
    const placement = placeTourCard(section, area, options);
    expect(placement.side).toBe("bottom");
    expect(placement.top).toBe(165 + 167 + 16);
  });

  it("goes above a wide section near the bottom of the window", () => {
    const section = { top: 640, left: 288, width: 1116, height: 200 };
    expect(placeTourCard(section, area, options).side).toBe("top");
  });

  it("keeps the card inside the workspace when the target fills it", () => {
    const placement = placeTourCard({ top: 82, left: 6, width: 1428, height: 812 }, area, options);
    expect(placement.side).toBe("overlay");
    expect(placement.left + placement.width).toBeLessThanOrEqual(area.right);
    expect(placement.top + options.height).toBeLessThanOrEqual(area.bottom);
  });
});

describe("clipTourRect", () => {
  it("clips a section scrolled partly above the workspace without stretching it", () => {
    expect(clipTourRect({ top: 20, left: 300, width: 800, height: 200 }, area, 8)).toEqual({ top: 76, left: 292, width: 816, height: 152 });
  });

  it("returns null for an element outside the workspace", () => {
    expect(clipTourRect({ top: 920, left: 300, width: 800, height: 200 }, area, 8)).toBeNull();
  });
});
