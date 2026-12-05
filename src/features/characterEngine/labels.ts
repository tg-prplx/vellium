import type { TranslationKey } from "../../shared/i18n";
import type { CeEmotionKey } from "../../shared/types/characterEngine";

/** Dynamic translation keys (emotion/relationship/subsystem names) still come from the typed dictionary. */
export const tk = (key: string) => key as TranslationKey;

export const SIGNED_EMOTIONS = new Set<CeEmotionKey>(["valence", "dominance"]);

export function emotionRange(key: CeEmotionKey): [number, number] {
  return SIGNED_EMOTIONS.has(key) ? [-1, 1] : [0, 1];
}

export function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}

export function signedPercent(value: number) {
  const rounded = Math.round(value * 100);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

export function shortDate(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** Top changed keys of an event payload, for compact history rows. */
export function payloadDeltas(payload: Record<string, unknown>, field = "deltas"): Array<[string, number]> {
  const raw = payload[field] ?? payload.values;
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw as Record<string, unknown>)
    .map(([key, value]) => [key, Number(value)] as [string, number])
    .filter(([, value]) => Number.isFinite(value) && (payload[field] === undefined || value !== 0))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 4);
}
