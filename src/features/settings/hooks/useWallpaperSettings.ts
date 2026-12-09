import { useRef, useState } from "react";
import type { TranslationKey } from "../../../shared/i18n";
import type { AppSettings } from "../../../shared/types/contracts";
import { applyWallpaperThemePalette, clearWallpaperTheme, generateWallpaperThemePalette, isWallpaperThemeEnabled, readWallpaperThemePalette, setWallpaperThemeEnabled, storeWallpaperThemePalette } from "../../../shared/wallpaperTheme";

type ShowResult = (message: string, variant?: "info" | "success" | "error") => void;

async function prepareSimpleModeWallpaper(file: File, t: (key: TranslationKey) => string): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error(t("settings.wallpaperInvalidFile"));
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error(t("settings.wallpaperTooLarge"));
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(t("settings.wallpaperUnreadable")));
      image.src = objectUrl;
    });

    const maxEdge = 2560;
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error(t("settings.wallpaperProcessingUnavailable"));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Simple Mode wallpaper upload and its derived color theme. The generic patch
 * lifecycle and the debounced slider patch queue stay in the screen.
 */
export function useWallpaperSettings({ settings, patch, t, showResult, setSettingsSaveState }: {
  settings: AppSettings | null;
  patch: (next: Partial<AppSettings>) => Promise<void>;
  t: (key: TranslationKey) => string;
  showResult: ShowResult;
  setSettingsSaveState: (state: "idle" | "saving" | "saved" | "error") => void;
}) {
  const [wallpaperThemeEnabled, setWallpaperThemeEnabledState] = useState(isWallpaperThemeEnabled);
  const [wallpaperThemePalette, setWallpaperThemePalette] = useState(readWallpaperThemePalette);
  const [wallpaperThemeGenerating, setWallpaperThemeGenerating] = useState(false);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);

  async function handleWallpaperFile(file: File | null) {
    if (!file) return;
    setSettingsSaveState("saving");
    try {
      const dataUrl = await prepareSimpleModeWallpaper(file, t);
      await patch({ simpleModeWallpaper: dataUrl });
      if (wallpaperThemeEnabled) {
        await regenerateWallpaperTheme(dataUrl, false);
      }
      showResult(t("settings.wallpaperApplied"), "success");
    } catch (error) {
      setSettingsSaveState("error");
      showResult(error instanceof Error ? error.message : String(error), "error");
    } finally {
      if (wallpaperInputRef.current) wallpaperInputRef.current.value = "";
    }
  }

  async function regenerateWallpaperTheme(source = settings?.simpleModeWallpaper || "", announce = true) {
    if (!source || wallpaperThemeGenerating) return;
    setWallpaperThemeGenerating(true);
    try {
      const palette = await generateWallpaperThemePalette(source);
      storeWallpaperThemePalette(palette);
      applyWallpaperThemePalette(palette);
      setWallpaperThemePalette(palette);
      if (announce) showResult(t("settings.wallpaperThemeGenerated"), "success");
    } catch {
      showResult(t("settings.wallpaperThemeError"), "error");
    } finally {
      setWallpaperThemeGenerating(false);
    }
  }

  function handleWallpaperThemeToggle(enabled: boolean) {
    setWallpaperThemeEnabled(enabled);
    setWallpaperThemeEnabledState(enabled);
    if (!enabled) {
      clearWallpaperTheme();
      return;
    }
    if (settings?.simpleModeWallpaper) {
      void regenerateWallpaperTheme(settings.simpleModeWallpaper);
    }
  }

  async function handleWallpaperRemove() {
    await patch({ simpleModeWallpaper: "" });
    clearWallpaperTheme();
  }

  return {
    wallpaperThemeEnabled,
    wallpaperThemePalette,
    wallpaperThemeGenerating,
    wallpaperInputRef,
    handleWallpaperFile,
    regenerateWallpaperTheme,
    handleWallpaperThemeToggle,
    handleWallpaperRemove
  };
}
