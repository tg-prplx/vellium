/** Only turns without a snapshot (legacy history and pending input) use current attendance. */
export function wasPresent(recorded: string | null | undefined, characterId: string, absentCharacterIds: readonly string[]): boolean {
  if (recorded == null) return !absentCharacterIds.includes(characterId);
  try {
    const present: unknown = JSON.parse(recorded);
    return Array.isArray(present) && present.includes(characterId);
  } catch {
    return false;
  }
}
