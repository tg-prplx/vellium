import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CharacterPortraitCard, portraitHue } from "../../../components/CharacterPortraitCard";
import type { CharacterDetail } from "../../../shared/types/contracts";
import { topCharacterTags } from "./CharacterGallery";

const character = (id: string, tags: string[]) => ({ id, name: id, tags }) as unknown as CharacterDetail;

describe("topCharacterTags", () => {
  it("orders tags by use, breaks ties alphabetically and counts a tag once per character", () => {
    const characters = [character("a", ["Fantasy", "Humor", "Fantasy"]), character("b", ["Sci-Fi", "Fantasy"]), character("c", [" Humor ", ""])];
    expect(topCharacterTags(characters)).toEqual(["Fantasy", "Humor", "Sci-Fi"]);
    expect(topCharacterTags(characters, 1)).toEqual(["Fantasy"]);
  });
});

describe("CharacterPortraitCard", () => {
  it("falls back to an initial on a per-name hue when there is no art", () => {
    const html = renderToStaticMarkup(<CharacterPortraitCard name="lira" openLabel="Open lira" onOpen={() => undefined} />);
    expect(html).toContain("is-fallback");
    expect(html).toContain(">L<");
    expect(html).toContain(`--portrait-hue:${portraitHue("lira")}`);
    expect(portraitHue("lira")).toBe(portraitHue("lira"));
  });

  it("keeps actions outside the main button", () => {
    const html = renderToStaticMarkup(<CharacterPortraitCard name="Ann" imageSrc="/a.png" openLabel="Open Ann" onOpen={() => undefined} actions={<button type="button">Chat</button>} />);
    expect(html).not.toMatch(/<button[^>]*portrait-card-open[^>]*>(?:(?!<\/button>).)*<button/s);
    expect(html).toContain('aria-label="Open Ann"');
  });
});
