import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CharacterDetail, ChatSession } from "../../../shared/types/contracts";
import { SimpleHomeCharacters, pickHomeCharacters } from "./SimpleHomeCharacters";

const character = (id: string, name = id, tags: string[] = []) => ({ id, name, tags, avatarUrl: null }) as unknown as CharacterDetail;
const chat = (id: string, characterId: string | null, characterIds?: string[]) =>
  ({ id, title: id, characterId, characterIds, createdAt: "2026-01-01T00:00:00Z" }) as ChatSession;

const noop = () => undefined;

describe("pickHomeCharacters", () => {
  it("puts characters from the newest chats first, then keeps library order", () => {
    const characters = ["a", "b", "c", "d"].map((id) => character(id));
    const chats = [chat("1", "c"), chat("2", null, ["d", "c"]), chat("3", "missing")];
    expect(pickHomeCharacters(characters, chats).map((item) => item.id)).toEqual(["c", "d", "a", "b"]);
  });

  it("caps the list", () => {
    const characters = Array.from({ length: 10 }, (_, index) => character(`c${index}`));
    expect(pickHomeCharacters(characters, [], 6)).toHaveLength(6);
  });
});

describe("SimpleHomeCharacters", () => {
  it("offers one-click start buttons and a link to the full list when some are hidden", () => {
    const characters = Array.from({ length: 8 }, (_, index) => character(`c${index}`, `Hero ${index}`, ["Fantasy"]));
    const html = renderToStaticMarkup(<SimpleHomeCharacters characters={characters} chats={[]} onStart={noop} onBrowseAll={noop} />);
    expect(html).toContain("Start with a character");
    expect(html.match(/class="portrait-card is-sm/g)).toHaveLength(6);
    expect(html).toContain("Start a new chat with Hero 0");
    expect(html).toContain("All characters (8)");
  });

  it("hides the full-list link when every character is already shown", () => {
    const html = renderToStaticMarkup(<SimpleHomeCharacters characters={[character("a", "Ann")]} chats={[]} onStart={noop} onBrowseAll={noop} />);
    expect(html).not.toContain("All characters");
  });

  it("points to the character library when there are no characters", () => {
    const html = renderToStaticMarkup(<SimpleHomeCharacters characters={[]} chats={[]} onStart={noop} onBrowseAll={noop} />);
    expect(html).toContain("is-empty");
    expect(html).toContain("No characters yet");
    expect(html).toContain("Open characters");
  });
});
