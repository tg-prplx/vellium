import { describe, expect, it } from "vitest";
import { pictureRating, withLeadTags } from "./rating.js";

const adult = { look: "young woman, fair skin, long black hair", outfit: "black one-piece swimsuit" };
const frame = (prompt: string) => ({ prompt });
describe("picture rating", () => {
  it("follows the picture's content", () => {
    expect(pictureRating({}, frame("Mika looks at the sea."), [{ ...adult, outfit: "white sweater" }])).toBe("safe");
    expect(pictureRating({}, frame("Mika leans on the lounger."), [adult])).toBe("sensitive");
    expect(pictureRating({}, frame("Mika stands topless by the pool."), [adult])).toBe("nsfw");
    expect(pictureRating({}, frame("Mika stretches."), [{ ...adult, outfit: "no clothing" }])).toBe("nsfw");
    expect(pictureRating({}, frame("They have sex on the lounger."), [adult])).toBe("explicit");
  });
  it("is capped by the story setting", () => {
    expect(pictureRating({ imageRating: "sensitive" }, frame("Mika stands topless by the pool."), [adult])).toBe("sensitive");
    expect(pictureRating({ imageRating: "safe" }, frame("Mika leans on the lounger."), [adult])).toBe("safe");
  });
  it("never goes above safe when someone looks like a minor", () => {
    expect(pictureRating({}, frame("She stands naked."), [{ look: "little girl, short hair", outfit: "no clothing" }])).toBe("safe");
    expect(pictureRating({}, frame("She stands naked."), [{ look: "15 years old, short hair", outfit: "no clothing" }])).toBe("safe");
  });
  it("places rating tags after the quality tags", () => {
    expect(withLeadTags("masterpiece, best quality, score_7, newest, anime coloring. A key visual.", ["nsfw", "nude"])).toBe("masterpiece, best quality, score_7, newest, nsfw, nude, anime coloring. A key visual.");
    expect(withLeadTags("watercolor, soft light", ["safe"])).toBe("safe, watercolor, soft light");
  });
});
