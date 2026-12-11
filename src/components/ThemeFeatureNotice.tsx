import { useEffect, useState } from "react";
import { applyDesktopTheme } from "../shared/desktopThemes";
import { markThemesAnnounced } from "../shared/featureAnnouncements";
import { useI18n } from "../shared/i18n";
import type { DesktopTheme } from "../shared/types/appearance";
import { useExitPresence } from "../shared/useExitPresence";
import { ModalShell } from "./ModalShell";

export function ThemeFeatureNotice({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const [saving, setSaving] = useState<DesktopTheme | null>(null);
  const [failed, setFailed] = useState(false);
  const visible = useExitPresence(open, enabled);
  useEffect(() => {
    if (enabled) markThemesAnnounced();
  }, [enabled]);

  async function select(theme: DesktopTheme) {
    if (!open || saving) return;
    setSaving(theme);
    setFailed(false);
    try {
      await applyDesktopTheme(theme);
      setOpen(false);
    } catch {
      setFailed(true);
      setSaving(null);
    }
  }

  if (!enabled || !visible) return null;
  return (
    <ModalShell size="sm" title={t("themes.announcement")} closeLabel={t("common.close")}
      onClose={() => setOpen(false)} closeDisabled={!!saving}
      surfaceClassName="theme-notice" layerClassName={open ? "" : "is-dismissing"}>
      <div className="theme-notice-options">
        {(["dotted", "femme-soule"] as const).map(theme => (
          <button type="button" key={theme} data-theme-preview={theme}
            disabled={!!saving || !open} onClick={() => void select(theme)}>
            <span>{t(theme === "dotted" ? "themes.dotted" : "settings.femmeSoule")}</span>
            <small>{saving === theme ? t("settings.autosaveSaving") :
              t(theme === "dotted" ? "themes.dottedHint" : "themes.chatHint")}</small>
          </button>
        ))}
      </div>
      {failed && <p role="alert" className="mt-3 text-sm text-danger">{t("themes.applyFailed")}</p>}
    </ModalShell>
  );
}
