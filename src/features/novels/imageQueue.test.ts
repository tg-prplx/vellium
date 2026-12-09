import { describe, expect, it } from "vitest";
import { DEFAULT_NOVEL_CONFIG, type NovelAsset, type NovelIllustration, type NovelStory } from "../../shared/types/novels";
import { findNovelImage, novelImageQueue } from "./imageQueue";

const asset = (id: string, kind: NovelAsset["kind"]): NovelAsset => ({
  id, kind, prompt: "", seed: 1, url: null, status: "pending", width: 512, height: 512
});
const frame = (id: string): NovelIllustration => ({
  id, prompt: "", characterIds: [], atLine: 0, seed: 1, url: null, status: "pending"
});
const memory = { summary: "", facts: [], threads: [], characters: [] };
const story: NovelStory = {
  id: "queue", title: "Synthetic queue", config: DEFAULT_NOVEL_CONFIG, cast: [], memory,
  turns: [], cursor: { scene: 0, line: 0 }, revision: 0, createdAt: "", updatedAt: "", cache: null,
  backgrounds: { pier: asset("background", "background") }, sprites: { guest: asset("sprite", "sprite") },
  scenes: ["first", "second"].map((id) => ({
    id, title: "", location: "", pov: "", lines: [], question: "", choices: [],
    illustrations: [frame(id + "-opening"), frame(id + "-ending")], memory, createdAt: ""
  }))
};

describe("novel image queue", () => {
  it("renders backgrounds and sprites before scene frames without reordering scene cuts", () => {
    expect(novelImageQueue(story).map((image) => image.id)).toEqual([
      "background", "sprite", "first-opening", "first-ending", "second-opening", "second-ending"
    ]);
    expect(story.scenes[0].illustrations.map((image) => image.id)).toEqual(["first-opening", "first-ending"]);
  });

  it("finds the authoritative image after an update, including failed frames", () => {
    const updatedFrame: NovelIllustration = { ...story.scenes[1].illustrations[1], status: "error", error: "Synthetic render failure" };
    const updated = { ...story, scenes: [story.scenes[0], { ...story.scenes[1], illustrations: [story.scenes[1].illustrations[0], updatedFrame] }] };
    expect(findNovelImage(updated, "second-ending")).toBe(updatedFrame);
    expect(findNovelImage(updated, "background")).toBe(story.backgrounds!.pier);
    expect(findNovelImage(updated, "sprite")).toBe(story.sprites!.guest);
    expect(findNovelImage(updated, "first-opening")).toBe(story.scenes[0].illustrations[0]);
    expect(findNovelImage(updated, "missing")).toBeUndefined();
  });

  it("handles old stories without layered assets and empty scenes", () => {
    const { backgrounds, sprites, ...legacy } = story;
    expect(novelImageQueue(legacy).map((image) => image.id)).toEqual(["first-opening", "first-ending", "second-opening", "second-ending"]);
    const empty = { ...legacy, scenes: [] };
    expect(novelImageQueue(empty)).toEqual([]);
    expect(findNovelImage(empty, "missing")).toBeUndefined();
  });
});
