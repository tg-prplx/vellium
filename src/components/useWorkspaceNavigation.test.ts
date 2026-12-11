import { describe, expect, it } from "vitest";
import { menuFocusIndex } from "./useWorkspaceNavigation";

describe("desktop workspace menu", () => {
  it("enters at either end and wraps at the boundaries", () => {
    expect(menuFocusIndex("ArrowDown", -1, 4)).toBe(0);
    expect(menuFocusIndex("ArrowUp", -1, 4)).toBe(3);
    expect(menuFocusIndex("ArrowDown", 3, 4)).toBe(0);
    expect(menuFocusIndex("ArrowUp", 0, 4)).toBe(3);
    expect(menuFocusIndex("Home", 2, 4)).toBe(0);
    expect(menuFocusIndex("End", 1, 4)).toBe(3);
  });
  it("leaves Tab, activation and direct destinations to the browser", () => {
    expect(menuFocusIndex("Tab", 1, 4)).toBeNull();
    expect(menuFocusIndex("Enter", 1, 4)).toBeNull();
    expect(menuFocusIndex("ArrowDown", -1, 0)).toBeNull();
  });
});
