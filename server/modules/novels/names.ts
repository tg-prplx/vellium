/** Name matching across scripts. A small model often writes "Vera" in picture
 * lines while the story says "Вера"; both fold to the same key. */
const CYR: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
export function nameKey(name: string) {
  return name.trim().toLocaleLowerCase().split("").map((ch) => CYR[ch] ?? ch).join("")
    // Common spelling variants: Ilya/Ilia, Yulia/Julia, Kh/H.
    .replace(/ia$/, "ya").replace(/^j/, "y").replace(/kh/g, "h").replace(/[^a-z0-9À-ɏ぀-ヿ一-鿿]+/g, " ").trim();
}
export const sameName = (a: string, b: string) => Boolean(a.trim() && b.trim()) && nameKey(a) === nameKey(b);
/** Same person by full name or by first name (at least three letters). */
export function matchesPerson(name: string, personName: string) {
  if (sameName(name, personName)) return true;
  const first = nameKey(personName).split(" ")[0], given = nameKey(name).split(" ")[0];
  return first.length >= 3 && (first === nameKey(name) || given === first);
}
