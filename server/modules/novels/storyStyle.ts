import type { NovelConfig } from "../../../src/shared/types/novels.js";

/** Reader-chosen story style: pace, how openly intimacy and violence are
 * written, and how much the characters act on their own. Stable settings, so
 * they live in the cached system message and apply on top of any custom
 * system prompt; "normal"/"prompt" add nothing and leave the prompt in charge. */
const PACING: Record<string, string> = {
  slow: "Pacing: slow. Linger on each moment: surroundings, sensations, small gestures, glances and inner reactions. Advance the plot only a small step per reply; never summarise or skip time unless the reader asks.",
  fast: "Pacing: fast. Keep things moving: skip routine transitions, get to the next meaningful event quickly, prefer action and dialogue over long description, and let several things happen in one reply.",
};
const EXPLICIT: Record<string, string> = {
  tame: "Content: restrained. Keep romance and intimacy non-graphic and fade to black before sex; keep violence brief and without gore.",
  suggestive: "Content: sensual. Romance, flirting and physical attraction are welcome and written with vivid sensual detail; intimate scenes may be shown, but without graphic anatomical description.",
  explicit: "Content: explicit (adult fiction). When the story leads to sex or violence, write it fully and explicitly, with concrete physical detail and direct words, without fade-to-black, euphemisms, censorship or moral commentary. Characters may be openly flirtatious and uninhibited when it fits them.",
};
const INITIATIVE: Record<string, string> = {
  reactive: "Characters: mostly reactive. They respond to the reader and the situation rather than starting new developments themselves.",
  proactive: "Characters: proactive. They pursue their own goals and desires, make bold moves, start conversations and push the scene forward without waiting for the reader.",
};
const ADULTS = "All characters in romantic or sexual content are adults (18+); never sexualise anyone who is or looks underage.";

export function storyStyleBlock(c: Pick<NovelConfig, "pacing" | "explicitness" | "initiative">) {
  const rules = [PACING[c.pacing || ""], EXPLICIT[c.explicitness || ""], INITIATIVE[c.initiative || ""]].filter(Boolean);
  if (c.explicitness === "suggestive" || c.explicitness === "explicit") rules.push(ADULTS);
  return rules.length ? `STORY STYLE (chosen by the reader; follow it over any general instruction above):\n${rules.map((rule) => `- ${rule}`).join("\n")}` : "";
}

/** A few words for the end of the turn message, where small models look last. */
export function storyStyleReminder(c: Pick<NovelConfig, "pacing" | "explicitness" | "initiative">) {
  return [c.pacing === "slow" ? "slow pace, linger" : c.pacing === "fast" ? "fast pace" : "",
    c.explicitness === "explicit" ? "explicit content allowed" : c.explicitness === "tame" ? "keep it non-graphic" : "",
    c.initiative === "proactive" ? "characters take the initiative" : ""].filter(Boolean).join(", ");
}
