import { describe, expect, it } from "vitest";
import { en } from "../../shared/locales/en";
import { ru } from "../../shared/locales/ru";
import { buildChatTourSteps } from "./chatTourSteps";

describe("buildChatTourSteps", () => {
  it("has translated copy for every step in English and Russian", () => {
    for (const dictionary of [en, ru] as Array<Record<string, string>>) {
      const steps = buildChatTourSteps((key) => dictionary[key] ?? `missing:${key}`);
      expect(steps.length).toBeGreaterThan(5);
      for (const step of steps) {
        expect(step.title).not.toMatch(/^missing:/);
        expect(step.description).not.toMatch(/^missing:/);
      }
    }
  });

  it("uses unique ids and opens on the chat tab", () => {
    const steps = buildChatTourSteps((key) => key);
    expect(new Set(steps.map((step) => step.id)).size).toBe(steps.length);
    expect(steps[0].tab).toBe("chat");
    expect(steps[steps.length - 1].target).toBeUndefined();
  });
});
