import { describe, expect, it } from "vitest";
import { DEFAULT_NOVEL_CONFIG, type NovelStory } from "../../../src/shared/types/novels.js";
import { storyStyleBlock, storyStyleReminder } from "./storyStyle.js";
import { liteMessages, liteSystemMessage } from "./litePrompt.js";
import { novelMessages } from "./prompts.js";
import { normalizeConfig } from "./normalize.js";
import { pictureRating } from "./rating.js";

const story = (config: Partial<NovelStory["config"]>): NovelStory => ({ id: "s", title: "", config: { ...DEFAULT_NOVEL_CONFIG, generationMode: "lite", premise: "A synthetic resort.", ...config }, cast: [],
  memory: { summary: "", facts: [], threads: [], characters: [] }, scenes: [], turns: [], cursor: { scene: 0, line: 0 }, revision: 0, createdAt: "", updatedAt: "", cache: null });

describe("story style settings", () => {
  it("adds nothing at the defaults, so the prompt stays in charge", () => {
    expect(storyStyleBlock({})).toBe("");
    expect(storyStyleBlock(normalizeConfig({}))).toBe("");
    expect(normalizeConfig({ pacing: "warp", explicitness: "max" })).toMatchObject({ pacing: "normal", explicitness: "prompt", initiative: "normal" });
  });
  it("describes each chosen setting and always requires adults for sensual or explicit content", () => {
    const block = storyStyleBlock({ pacing: "slow", explicitness: "explicit", initiative: "proactive" });
    expect(block).toContain("Pacing: slow."); expect(block).toContain("Content: explicit"); expect(block).toContain("Characters: proactive.");
    expect(block).toContain("adults (18+)");
    expect(storyStyleBlock({ explicitness: "tame" })).not.toContain("18+");
    expect(storyStyleReminder({ pacing: "fast", explicitness: "explicit" })).toBe("fast pace, explicit content allowed");
  });
  it("applies on top of a custom system prompt in both modes and stays stable between turns", () => {
    const custom = story({ systemPrompt: "MY OWN PROMPT", pacing: "fast", explicitness: "suggestive" });
    const system = liteSystemMessage(custom);
    expect(system.startsWith("MY OWN PROMPT\n\nSTORY STYLE")).toBe(true);
    expect(liteMessages(custom, "a").messages[0]).toEqual(liteMessages(custom, "b").messages[0]);
    expect(liteMessages(custom, "a").user).toContain("fast pace");
    const json = novelMessages({ ...custom, config: { ...custom.config, generationMode: "json" } }, "a").messages[0].content;
    expect(json).toContain("MY OWN PROMPT\nSTORY STYLE"); expect(json).toContain("Content: sensual.");
  });
  it("keeps pictures no more explicit than the text", () => {
    const people = [{ look: "young woman, long hair", outfit: "no clothing" }];
    expect(pictureRating({ explicitness: "tame" }, { prompt: "She stands naked." }, people)).toBe("sensitive");
    expect(pictureRating({ explicitness: "suggestive" }, { prompt: "They have sex." }, people)).toBe("nsfw");
    expect(pictureRating({ explicitness: "explicit" }, { prompt: "They have sex." }, people)).toBe("explicit");
  });
});
