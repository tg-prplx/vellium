import { Button } from "../../../components/Button";
import type { TranslationKey } from "../../../shared/i18n";
import type { WallpaperThemePalette } from "../../../shared/wallpaperTheme";
import { ToggleSwitch } from "./FormControls";
import { SettingRow } from "./SettingRow";

interface WallpaperThemePanelProps {
  enabled: boolean;
  generating: boolean;
  palette: WallpaperThemePalette | null;
  onToggle: (enabled: boolean) => void;
  onRegenerate: () => void;
  t: (key: TranslationKey) => string;
}

/** Rows for the accent palette taken from the wallpaper: on/off, then the swatches and a regenerate action. */
export function WallpaperThemePanel({ enabled, generating, palette, onToggle, onRegenerate, t }: WallpaperThemePanelProps) {
  return (
    <>
      <SettingRow toggle label={t("settings.wallpaperThemeTitle")} description={t("settings.wallpaperThemeDesc")}>
        <ToggleSwitch ariaLabel={t("settings.wallpaperThemeTitle")} checked={enabled} onChange={(event) => onToggle(event.target.checked)} />
      </SettingRow>
      {enabled ? (
        <SettingRow label={t("settings.wallpaperThemePalette")}>
          <div className="settings-wallpaper-theme-footer">
            <div className="settings-wallpaper-swatches" aria-label={t("settings.wallpaperThemePalette")}>
              {(palette?.swatches || []).slice(0, 4).map((color, index) => (
                <span key={`${color}-${index}`} style={{ backgroundColor: color }} />
              ))}
            </div>
            <Button disabled={generating} onClick={onRegenerate}>
              {generating ? t("settings.wallpaperThemeGenerating") : t("settings.wallpaperThemeRegenerate")}
            </Button>
          </div>
        </SettingRow>
      ) : null}
    </>
  );
}
