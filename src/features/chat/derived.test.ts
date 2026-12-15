import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../../shared/types/contracts";
import { emptyComposerAction, nextSpeakerIndex } from "./derived";

const message = (role: ChatMessage["role"], content = "text", characterName?: string) =>
  ({ id: `${role}-${content}`, role, content, characterName }) as ChatMessage;

describe("emptyComposerAction", () => {
  it("resends an unanswered message and continues after a reply", () => {
    expect(emptyComposerAction([message("user")])).toBe("resend");
    expect(emptyComposerAction([message("user"), message("assistant")])).toBe("continue");
  });

  it("looks past the tool rows stored after a reply", () => {
    expect(emptyComposerAction([message("user"), message("assistant"), message("tool")])).toBe("continue");
  });

  it("does nothing in an empty chat or after a stored error", () => {
    expect(emptyComposerAction([])).toBeNull();
    expect(emptyComposerAction([message("user"), message("assistant", "[Error] Provider failed")])).toBeNull();
  });
});

describe("nextSpeakerIndex", () => {
  const names = ["Ada", "Bo", "Cy"];

  it("passes the turn on in chat order and wraps around", () => {
    expect(nextSpeakerIndex([message("assistant", "a", "Ada"), message("user")], names)).toBe(1);
    expect(nextSpeakerIndex([message("assistant", "c", "Cy")], names)).toBe(0);
  });

  it("starts with the first participant when nobody present has spoken", () => {
    expect(nextSpeakerIndex([message("assistant", "x", "Removed")], names)).toBe(0);
  });
});
