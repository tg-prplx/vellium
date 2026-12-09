import { afterEach, describe, expect, it, vi } from "vitest";
import { applyWinterThemeState, isWinterSeasonDate, msUntilNextLocalMidnight, readWinterThemePreferences, resolveWinterThemeState, setWinterThemePreference, WINTER_THEME_CHANGE_EVENT } from "./winterSeason";

const local = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute);

afterEach(() => vi.unstubAllGlobals());

describe("winter preferences", () => {
  it("keeps independent choices and notifies the mounted UI", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const listener = vi.fn();
    target.addEventListener(WINTER_THEME_CHANGE_EVENT, listener);
    expect(readWinterThemePreferences()).toEqual({ enabled: true, snow: true });
    setWinterThemePreference("snow", false);
    setWinterThemePreference("enabled", false);
    setWinterThemePreference("enabled", true);
    expect(readWinterThemePreferences()).toEqual({ enabled: true, snow: false });
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("still allows switching off snow when storage rejects writes", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); } });
    vi.stubGlobal("window", new EventTarget());
    setWinterThemePreference("snow", false);
    expect(readWinterThemePreferences().snow).toBe(false);
    setWinterThemePreference("snow", true);
    setWinterThemePreference("enabled", true);
  });
});

describe("winter document marker", () => {
  it("removes seasonal styling at the March boundary without changing other root attributes", () => {
    const root = { dataset: { season: "winter", simpleWallpaper: "active" } };
    applyWinterThemeState(resolveWinterThemeState(local(2027, 3, 1), { enabled: true, snow: true }, false), root as unknown as HTMLElement);
    expect(root.dataset).toEqual({ simpleWallpaper: "active" });
  });
});

describe("isWinterSeasonDate", () => {
  it("starts on December 1, not November 30", () => {
    expect(isWinterSeasonDate(local(2026, 11, 30, 23, 59))).toBe(false);
    expect(isWinterSeasonDate(local(2026, 12, 1, 0, 0))).toBe(true);
  });

  it("covers the whole of December and January across the new year", () => {
    expect(isWinterSeasonDate(local(2026, 12, 31, 23, 59))).toBe(true);
    expect(isWinterSeasonDate(local(2027, 1, 1, 0, 0))).toBe(true);
    expect(isWinterSeasonDate(local(2027, 1, 31))).toBe(true);
  });

  it("ends after February 28 in a common year", () => {
    expect(isWinterSeasonDate(local(2027, 2, 28, 23, 59))).toBe(true);
    expect(isWinterSeasonDate(local(2027, 3, 1, 0, 0))).toBe(false);
  });

  it("includes February 29 in a leap year and ends on March 1", () => {
    expect(isWinterSeasonDate(local(2028, 2, 28))).toBe(true);
    expect(isWinterSeasonDate(local(2028, 2, 29, 23, 59))).toBe(true);
    expect(isWinterSeasonDate(local(2028, 3, 1, 0, 0))).toBe(false);
  });

  it("is off through spring, summer and autumn", () => {
    for (const month of [3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      expect(isWinterSeasonDate(local(2027, month, 15))).toBe(false);
    }
  });

  it("treats an invalid date as out of season", () => {
    expect(isWinterSeasonDate(new Date(Number.NaN))).toBe(false);
  });
});

describe("msUntilNextLocalMidnight", () => {
  it("counts to the next local midnight, including the Feb 29 to Mar 1 rollover", () => {
    expect(msUntilNextLocalMidnight(local(2028, 2, 29, 23, 0))).toBe(60 * 60 * 1000);
    const next = new Date(local(2028, 2, 29, 23, 0).getTime() + msUntilNextLocalMidnight(local(2028, 2, 29, 23, 0)));
    expect(isWinterSeasonDate(next)).toBe(false);
  });

  it("never returns less than a second", () => {
    expect(msUntilNextLocalMidnight(new Date(2027, 1, 28, 23, 59, 59, 999))).toBe(1000);
  });
});

describe("resolveWinterThemeState", () => {
  const on = { enabled: true, snow: true };

  it("is fully on in season by default", () => {
    expect(resolveWinterThemeState(local(2026, 12, 9), on, false)).toEqual({ inSeason: true, active: true, snow: true });
  });

  it("does nothing out of season even when preferences are on", () => {
    expect(resolveWinterThemeState(local(2027, 3, 1, 0, 0), on, false)).toEqual({ inSeason: false, active: false, snow: false });
  });

  it("lets the user turn off the theme, which also stops snow", () => {
    expect(resolveWinterThemeState(local(2027, 1, 10), { enabled: false, snow: true }, false)).toEqual({ inSeason: true, active: false, snow: false });
  });

  it("lets the user turn off only the snow", () => {
    expect(resolveWinterThemeState(local(2027, 1, 10), { enabled: true, snow: false }, false)).toEqual({ inSeason: true, active: true, snow: false });
  });

  it("never snows when reduced motion is requested", () => {
    expect(resolveWinterThemeState(local(2027, 1, 10), on, true)).toEqual({ inSeason: true, active: true, snow: false });
  });
});
