import type { TranslationKey } from "../../../shared/i18n";
import type { WinterSeasonSnapshot } from "../../../shared/useWinterSeason";
import { setWinterThemePreference } from "../../../shared/winterSeason";
import { ToggleSwitch } from "./FormControls";
import { SettingRow, SettingsGroup } from "./SettingRow";

export function WinterThemePanel({ season, t, paused = false }: {
  paused?: boolean;
  season: WinterSeasonSnapshot;
  t: (key: TranslationKey) => string;
}) {
  const { preferences, reducedMotion, state } = season;
  if (!state.inSeason) return null;
  const snowDisabled = paused || !preferences.enabled || reducedMotion;

  return (
    <SettingsGroup id="settings-winter" title={t("settings.winterTitle")} description={t(paused ? "settings.winterPaused" : "settings.winterDates")}>
      <div className="winter-theme-preview" aria-hidden="true">
        <svg className="winter-theme-crystal" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M32 6v52M9.5 19l45 26M9.5 45l45-26M24 12l8 8 8-8M24 52l8-8 8 8M11 29l11-3-3-11M53 35l-11 3 3 11M19 49l3-11-11-3M45 15l-3 11 11 3" />
        </svg>
        <div className="winter-theme-preview-lines"><i /><i /><i /></div>
        <span className="winter-theme-preview-orbit" />
      </div>
      <SettingRow toggle disabled={paused} label={t("settings.winterEnabled")} description={t("settings.winterDescription")}>
        <ToggleSwitch disabled={paused} ariaLabel={t("settings.winterEnabled")} checked={preferences.enabled}
          onChange={(event) => setWinterThemePreference("enabled", event.target.checked)} />
      </SettingRow>
      <SettingRow toggle disabled={snowDisabled} label={t("settings.winterSnow")} description={t("settings.winterSnowDescription")}>
        <ToggleSwitch ariaLabel={t("settings.winterSnow")} checked={preferences.snow} disabled={snowDisabled}
          onChange={(event) => setWinterThemePreference("snow", event.target.checked)} />
      </SettingRow>
      {reducedMotion ? <p className="winter-motion-note" role="note">{t("settings.winterReducedMotion")}</p> : null}
    </SettingsGroup>
  );
}
