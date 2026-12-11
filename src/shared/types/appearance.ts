export interface DisplaySettings {
  fontScale: number;
  density: "comfortable" | "compact";
  simpleModeWallpaper: string;
  simpleModeWallpaperDim: number;
  simpleModeWallpaperBlur: number;
  simpleModeWallpaperPosition: "center" | "top" | "bottom";
}

export type DesktopTheme = "dotted" | "femme-soule";

export function normalizeDesktopTheme(value: unknown): DesktopTheme | null {
  return value === "dotted" || value === "femme-soule" ? value : null;
}

export interface AppearanceSettings extends DisplaySettings {
  theme: "dark" | "light" | "cream-rose" | "custom";
  /** Desktop Simple override. Narrow and legacy layouts keep the shared theme. */
  desktopSimpleTheme?: DesktopTheme | null;
  pluginThemeId?: string | null;
}
