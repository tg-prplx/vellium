import { useEffect, useState } from "react";
import {
  WINTER_THEME_CHANGE_EVENT,
  msUntilNextLocalMidnight,
  prefersReducedMotion,
  readWinterThemePreferences,
  resolveWinterThemeState,
  type WinterThemePreferences,
  type WinterThemeState
} from "./winterSeason";

export interface WinterSeasonSnapshot {
  preferences: WinterThemePreferences;
  reducedMotion: boolean;
  state: WinterThemeState;
}

function snapshot(): WinterSeasonSnapshot {
  const preferences = readWinterThemePreferences();
  const reducedMotion = prefersReducedMotion();
  return { preferences, reducedMotion, state: resolveWinterThemeState(new Date(), preferences, reducedMotion) };
}

function sameSnapshot(a: WinterSeasonSnapshot, b: WinterSeasonSnapshot) {
  return a.reducedMotion === b.reducedMotion
    && a.preferences.enabled === b.preferences.enabled
    && a.preferences.snow === b.preferences.snow
    && a.state.inSeason === b.state.inSeason
    && a.state.active === b.state.active
    && a.state.snow === b.state.snow;
}

/**
 * Current winter-season state. Re-evaluates only on real changes: a preference
 * toggle, the reduced-motion media query, returning to the window, and one
 * timer at the next local midnight (so March 1 turns it off in an open window).
 */
export function useWinterSeason(): WinterSeasonSnapshot {
  const [value, setValue] = useState(snapshot);

  useEffect(() => {
    let midnightTimer: number | undefined;
    const refresh = () => setValue((previous) => {
      const next = snapshot();
      return sameSnapshot(previous, next) ? previous : next;
    });
    const scheduleMidnight = () => {
      window.clearTimeout(midnightTimer);
      midnightTimer = window.setTimeout(() => {
        refresh();
        scheduleMidnight();
      }, msUntilNextLocalMidnight(new Date()));
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      refresh();
      // Timers drift while a laptop sleeps; re-arm against the wall clock.
      scheduleMidnight();
    };
    const motionQuery = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

    scheduleMidnight();
    window.addEventListener(WINTER_THEME_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    motionQuery?.addEventListener("change", refresh);
    return () => {
      window.clearTimeout(midnightTimer);
      window.removeEventListener(WINTER_THEME_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
      motionQuery?.removeEventListener("change", refresh);
    };
  }, []);

  return value;
}
