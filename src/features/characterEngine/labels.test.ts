import { describe, expect, it } from "vitest";
import { payloadDeltas } from "./labels";

describe("character event display", () => {
  it("shows a manual reset to zero rather than hiding the changed parameter", () => {
    expect(payloadDeltas({ values: { anger: 0, fear: 0.4 } })).toEqual([["fear", 0.4], ["anger", 0]]);
  });

  it("omits zero reaction deltas and malformed values", () => {
    expect(payloadDeltas({ deltas: { anger: 0, fear: 0.2, stress: "invalid" } })).toEqual([["fear", 0.2]]);
  });
});
