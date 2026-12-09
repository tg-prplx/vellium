/**
 * Seasonal winter look: icy palette, frosted surfaces and optional snowfall.
 * It is active from December 1 through the last day of February (local date)
 * and disappears by itself on March 1. Users can switch the look and the snow
 * off separately; both choices live in localStorage like the wallpaper theme.
 */

const ENABLED_KEY = "vellium.winterTheme.enabled";
const SNOW_KEY = "vellium.winterTheme.snow";
const sessionFlags = new Map<string, boolean>();
export const WINTER_THEME_CHANGE_EVENT = "winter-theme-change";

export interface WinterThemePreferences {
  enabled: boolean;
  snow: boolean;
}

export interface WinterThemeState {
  /** The date falls inside the winter window. */
  inSeason: boolean;
  /** Winter palette and frost are applied. */
  active: boolean;
  /** Snowfall is rendered. */
  snow: boolean;
}

/** December, January and February by the local calendar: Dec 1 to Feb 28/29 inclusive. */
export function isWinterSeasonDate(date: Date): boolean {
  const time = date.getTime();
  if (!Number.isFinite(time)) return false;
  const month = date.getMonth();
  return month === 11 || month === 0 || month === 1;
}

/** Milliseconds until the next local midnight, so an open window drops the theme on March 1. */
export function msUntilNextLocalMidnight(date: Date): number {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);
  return Math.max(1000, next.getTime() - date.getTime());
}

export function resolveWinterThemeState(
  now: Date,
  preferences: WinterThemePreferences,
  reducedMotion: boolean
): WinterThemeState {
  const inSeason = isWinterSeasonDate(now);
  const active = inSeason && preferences.enabled;
  return { inSeason, active, snow: active && preferences.snow && !reducedMotion };
}

function readFlag(key: string): boolean {
  if (sessionFlags.has(key)) return sessionFlags.get(key)!;
  try {
    return localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, String(value));
    sessionFlags.delete(key);
  } catch {
    // Storage can be unavailable (private mode, quota); the choice then lasts for this session only.
    sessionFlags.set(key, value);
  }
}

export function readWinterThemePreferences(): WinterThemePreferences {
  return { enabled: readFlag(ENABLED_KEY), snow: readFlag(SNOW_KEY) };
}

export function setWinterThemePreference(key: keyof WinterThemePreferences, value: boolean) {
  writeFlag(key === "enabled" ? ENABLED_KEY : SNOW_KEY, value);
  window.dispatchEvent(new CustomEvent(WINTER_THEME_CHANGE_EVENT, { detail: readWinterThemePreferences() }));
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Marks the document root; all winter styling hangs off `data-season="winter"`. */
export function applyWinterThemeState(state: WinterThemeState, root = document.documentElement) {
  if (state.active) {
    root.dataset.season = "winter";
  } else if (root.dataset.season === "winter") {
    delete root.dataset.season;
  }
}
