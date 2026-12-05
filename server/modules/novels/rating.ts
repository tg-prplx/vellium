import type { NovelConfig, NovelIllustration } from "../../../src/shared/types/novels.js";

/** Anima (and most anime models) understand four rating tags. Without one the
 * model drifts both ways: unwanted nudity in calm scenes, clothes kept on in
 * scenes that need none. Each picture gets the rating its content implies,
 * capped by the story's setting. */
export type PictureRating = "safe" | "sensitive" | "nsfw" | "explicit";
const ORDER: PictureRating[] = ["safe", "sensitive", "nsfw", "explicit"];
const EXPLICIT = /\b(?:sex|sexual(?:ly)?|intercourse|penetrat\w*|fuck\w*|cum(?:ming|shot)?|orgasm\w*|masturbat\w*|genitals?|penis|vagina|pussy|cock|dick|blowjob|fellatio|cunnilingus|handjob|ejaculat\w*|thrust\w*|missionary|doggystyle|cowgirl position)\b/i;
const NSFW = /\b(?:nude|naked|nudity|topless|bottomless|nipples?|bare (?:breasts?|chest|butt|ass|bottom)|exposed (?:breasts?|chest)|breasts? (?:exposed|bare)|undress\w*|strip(?:s|ped|ping)? (?:naked|off)|no clothing|nothing on|grop\w*|fondl\w*|lingerie|underwear only|panties only)\b/i;
const SENSITIVE = /\b(?:bikini|swimsuit|swimwear|underwear|panties|bra|cleavage|towel|bath(?:ing|tub)?|shower|kiss\w*|embrac\w*|cuddl\w*|seductive\w*|sexy|suggestive|lap|straddl\w*|lick\w*|wet (?:shirt|clothes)|thighs?|bottom)\b/i;
// Never rate a picture with a minor in it above "safe".
const MINOR = /\b(?:child|children|kid|kids|toddler|little (?:girl|boy)|loli|shota|elementary|middle school|underage|minor|preteen|infant|baby)\b|\b(?:[1-9]|1[0-7])[- ](?:years?[- ]old|yo)\b/i;

export function pictureRating(config: Pick<NovelConfig, "imageRating" | "explicitness">, frame: Pick<NovelIllustration, "prompt">, people: Array<{ look: string; outfit: string }>): PictureRating {
  const text = `${frame.prompt} ${people.map((p) => p.outfit).join(" ")}`;
  if (people.some((p) => MINOR.test(p.look))) return "safe";
  const found: PictureRating = EXPLICIT.test(text) ? "explicit" : NSFW.test(text) || people.some((p) => /^no clothing$/i.test(p.outfit.trim())) ? "nsfw" : SENSITIVE.test(text) ? "sensitive" : "safe";
  // Pictures never go further than the text may: restrained text keeps them suggestive at most.
  const textCap: PictureRating = config.explicitness === "tame" ? "sensitive" : config.explicitness === "suggestive" ? "nsfw" : "explicit";
  const settingCap: PictureRating = config.imageRating === "safe" ? "safe" : config.imageRating === "sensitive" ? "sensitive" : "explicit";
  const cap = ORDER[Math.min(ORDER.indexOf(textCap), ORDER.indexOf(settingCap))];
  return ORDER[Math.min(ORDER.indexOf(found), ORDER.indexOf(cap))];
}

/** Rating and head count belong in Anima's first tag group, right after the
 * quality tags; a custom style without them gets the tags in front. */
export function withLeadTags(style: string, tags: string[]) {
  const lead = tags.filter(Boolean).join(", ");
  if (!lead) return style;
  const quality = /^((?:\s*(?:masterpiece|best quality|amazing quality|high quality|score_\d+|newest|recent|year \d{4}|absurdres|highres)\s*,)+)/i.exec(style);
  return quality ? `${quality[1]} ${lead},${style.slice(quality[1].length)}` : `${lead}, ${style}`;
}
