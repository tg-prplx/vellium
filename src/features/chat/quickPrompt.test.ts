import { describe, expect, it } from "vitest";
import { quickPromptEdit } from "./quickPrompt";

describe("quick prompts", () => {
  it("preserves the draft and replaces only the previous instruction", () => {
    const draft = "Сцена 1\n— Привет!  ";
    const first = quickPromptEdit(draft, "", "Продолжи.");
    expect(first.value).toBe("Продолжи.\n\n" + draft);
    expect(quickPromptEdit(first.value, first.prefix, "Диалог: ").value).toBe("Диалог: " + draft);
  });
  it("leaves an edited instruction intact", () => {
    expect(quickPromptEdit("Моя правка", "Объясни: ", "План: ").value).toBe("План: Моя правка");
  });
  it("does not accumulate repeated clicks in an empty composer", () => {
    const first = quickPromptEdit("", "", "Сцена.");
    expect(quickPromptEdit(first.value, first.prefix, "Сцена.").value).toBe("Сцена.");
  });
});
