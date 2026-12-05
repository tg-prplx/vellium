import { useEffect, useState } from "react";
import { api } from "../../shared/api";
import { useI18n } from "../../shared/i18n";
import type { AppSettings } from "../../shared/types/contracts";
import { AgentsScreen } from "../agents/public";
import { Button } from "../../components/Button";
import { ToggleSwitch } from "../../components/FormControls";
import { Notice } from "../../components/Panels";
import { SettingRow, SettingsGroup } from "../../components/SettingRow";

type LegacyView = "overview" | "agents";

export function LegacyScreen({
  initialAgentThreadId,
  onInitialAgentThreadHandled,
  embedded = false
}: {
  initialAgentThreadId?: string | null;
  onInitialAgentThreadHandled?: () => void;
  embedded?: boolean;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<LegacyView>(initialAgentThreadId ? "agents" : "overview");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState<"agents" | "interface" | null>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    api.settingsGet()
      .then(setSettings)
      .catch((error) => setStatus(error instanceof Error ? error.message : String(error)));
  }, []);

  useEffect(() => {
    if (initialAgentThreadId) setView("agents");
  }, [initialAgentThreadId]);

  useEffect(() => {
    const handler = (event: Event) => {
      const requestedView = (event as CustomEvent<{ view?: LegacyView }>).detail?.view;
      setView(requestedView === "agents" ? "agents" : "overview");
    };
    window.addEventListener("open-legacy-view", handler);
    return () => window.removeEventListener("open-legacy-view", handler);
  }, []);

  async function updateLegacySetting(
    kind: "agents" | "interface",
    patch: Partial<AppSettings>
  ) {
    setSaving(kind);
    setStatus("");
    try {
      const updated = await api.settingsUpdate(patch);
      setSettings(updated);
      window.dispatchEvent(new CustomEvent("settings-change", { detail: updated }));
      setStatus(t("legacy.saved"));
    } catch (error) {
      setStatus(`${t("legacy.saveFailed")}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSaving(null);
    }
  }

  if (view === "agents" && settings?.agentsEnabled) {
    return (
      <div className={embedded ? "flex min-h-[680px] flex-col overflow-hidden rounded-[var(--panel-radius)] bg-bg-secondary" : "flex h-full min-h-0 flex-col"}>
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle bg-bg-secondary px-4 py-2">
          <Button variant="ghost" onClick={() => setView("overview")}>← {t("legacy.back")}</Button>
          <span className="ui-badge is-warning">{t("legacy.badge")}</span>
        </div>
        <div className="min-h-0 flex-1">
          <AgentsScreen
            initialThreadId={initialAgentThreadId}
            onInitialThreadHandled={onInitialAgentThreadHandled}
          />
        </div>
      </div>
    );
  }

  const legacyInterfaceEnabled = settings?.alternateSimpleMode === false;

  return (
    <div className={embedded ? "space-y-4" : "h-full space-y-4 overflow-y-auto p-4 md:p-6"}>
      <Notice tone="warning" title={t("legacy.title")}>{t("legacy.description")}</Notice>

      <SettingsGroup
        title={t("legacy.agents")}
        description={t("legacy.agentsDesc")}
        actions={(
          <Button variant="primary" disabled={!settings?.agentsEnabled} onClick={() => setView("agents")}>
            {t("legacy.agentsOpen")}
          </Button>
        )}
      >
        <SettingRow toggle label={t("legacy.agentsEnable")} disabled={!settings || saving === "agents"}>
          <ToggleSwitch
            ariaLabel={t("legacy.agentsEnable")}
            checked={settings?.agentsEnabled === true}
            disabled={!settings || saving === "agents"}
            onChange={(event) => void updateLegacySetting("agents", { agentsEnabled: event.target.checked })}
          />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t("legacy.interface")} description={t("legacy.interfaceDesc")}>
        <SettingRow
          toggle
          label={legacyInterfaceEnabled ? t("legacy.interfaceEnable") : t("legacy.simpleActive")}
          disabled={!settings || saving === "interface"}
        >
          <ToggleSwitch
            ariaLabel={t("legacy.interface")}
            checked={legacyInterfaceEnabled}
            disabled={!settings || saving === "interface"}
            onChange={(event) => void updateLegacySetting("interface", { alternateSimpleMode: !event.target.checked })}
          />
        </SettingRow>
      </SettingsGroup>

      {status ? <p className="settings-group-note" role="status">{status}</p> : null}
    </div>
  );
}
