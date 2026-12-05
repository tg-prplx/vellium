import { describe, expect, it } from "vitest";
import { DEFAULT_NOVEL_CONFIG, type NovelStory } from "../../../src/shared/types/novels.js";
import { matchesPerson, sameName } from "./names.js";
import { parseLiteText } from "./liteFormat.js";
import { inferCamera } from "./protagonist.js";
import { scenePresence } from "./layers.js";

// Synthetic names and lines.
describe("names, questions and cameras from a real Gemma reply", () => {
  it("matches a person across Latin and Cyrillic spellings", () => {
    expect(sameName("Vera", "Вера")).toBe(true);
    expect(sameName("Ilya", "Илья")).toBe(true);
    expect(sameName("Lena", "Вера")).toBe(false);
    expect(matchesPerson("Вера", "Vera Novak")).toBe(true);
    expect(matchesPerson("Ли", "Lisa")).toBe(false);
  });
  it("takes a plain final line ending in '?' as the question before options", () => {
    const batch = parseLiteText("Лена улыбается и ждёт ответа.\nКак я отвечу на их вызов?\n> Соглашаюсь\n> Ухожу", []);
    expect(batch.question).toBe("Как я отвечу на их вызов?");
    expect(batch.scenes[0].lines.map((l) => l.text)).toEqual(["Лена улыбается и ждёт ответа."]);
    expect(parseLiteText("Вера: Ты идёшь?\n> Да\n> Нет", []).question).toBe("");
  });
  it("draws a narrator listed among the visible people from outside", () => {
    const s = { config: { ...DEFAULT_NOVEL_CONFIG, pov: "first" as const } };
    expect(inferCamera(s, { who: ["Vera", "Lena", "narrator"], see: "I stand opposite them, crossing my arms." })).toBe("external");
    expect(inferCamera(s, { who: ["Vera"], see: "Vera leans toward me." })).toBe("first-person");
  });
  it("puts speakers on stage when the cast is named in another script", () => {
    const vera = { id: "v", name: "Vera", description: "", appearance: "", personality: "", relationships: "", state: "" };
    const story = { config: { ...DEFAULT_NOVEL_CONFIG, pov: "third" }, persona: undefined, memory: { summary: "", facts: [], threads: [], characters: [vera] } } as unknown as NovelStory;
    expect(scenePresence(story, { lines: [{ speaker: "Вера", text: "Подвинься." }] }).map((c) => c.id)).toEqual(["v"]);
  });
});
