import { useRef, useState } from "react";
import { api } from "../../../shared/api";
import { triggerBlobDownload } from "../../../shared/download";
import type { TranslationKey } from "../../../shared/i18n";
import type { PluginDescriptor } from "../../../shared/types/contracts";
import { buildPluginPermissionDraft, buildPluginSettingsDraft, sanitizePluginSettingsFieldValue } from "../utils";

type ShowResult = (message: string, variant?: "info" | "success" | "error") => void;

/**
 * Plugin settings, permission and pluginfile dialogs. Owns their state and the
 * install/refresh/export flow; the screen keeps the catalog and plugin list rendering.
 */
export function usePluginManagement({ t, showResult, refreshPlugins, setPluginEnabled }: {
  t: (key: TranslationKey) => string;
  showResult: ShowResult;
  refreshPlugins: (options?: { force?: boolean; silent?: boolean }) => Promise<void>;
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
}) {
  const [pluginSettingsPlugin, setPluginSettingsPlugin] = useState<PluginDescriptor | null>(null);
  const [pluginSettingsDraft, setPluginSettingsDraft] = useState<Record<string, string | number | boolean>>({});
  const [pluginSettingsLoading, setPluginSettingsLoading] = useState(false);
  const [pluginSettingsSaving, setPluginSettingsSaving] = useState(false);
  const [pluginPermissionsPlugin, setPluginPermissionsPlugin] = useState<PluginDescriptor | null>(null);
  const [pluginPermissionsDraft, setPluginPermissionsDraft] = useState<Record<string, boolean>>({});
  const [pluginPermissionsSaving, setPluginPermissionsSaving] = useState(false);
  const [pluginPermissionsEnableAfterSave, setPluginPermissionsEnableAfterSave] = useState(false);
  const [pluginInstallBusy, setPluginInstallBusy] = useState(false);
  const pluginInstallInputRef = useRef<HTMLInputElement | null>(null);

  async function openPluginSettings(plugin: PluginDescriptor) {
    if (plugin.settingsFields.length === 0) return;
    setPluginSettingsPlugin(plugin);
    setPluginSettingsLoading(true);
    try {
      const current = await api.pluginGetSettings(plugin.id);
      setPluginSettingsDraft(buildPluginSettingsDraft(plugin, current));
    } catch (error) {
      showResult(String(error), "error");
      setPluginSettingsPlugin(null);
    } finally {
      setPluginSettingsLoading(false);
    }
  }

  async function savePluginSettings() {
    if (!pluginSettingsPlugin) return;
    setPluginSettingsSaving(true);
    try {
      const payload = Object.fromEntries(
        pluginSettingsPlugin.settingsFields.map((field) => [
          field.key,
          sanitizePluginSettingsFieldValue(field, pluginSettingsDraft[field.key] ?? field.defaultValue ?? "")
        ])
      );
      await api.pluginPatchSettings(pluginSettingsPlugin.id, payload);
      showResult(t("settings.pluginSettingsSaved"), "success");
      setPluginSettingsPlugin(null);
    } catch (error) {
      showResult(String(error), "error");
    } finally {
      setPluginSettingsSaving(false);
    }
  }

  function openPluginPermissions(plugin: PluginDescriptor, options?: { enableAfterSave?: boolean }) {
    setPluginPermissionsPlugin(plugin);
    setPluginPermissionsDraft(buildPluginPermissionDraft(plugin));
    setPluginPermissionsEnableAfterSave(options?.enableAfterSave === true && !plugin.enabled);
  }

  async function savePluginPermissions() {
    if (!pluginPermissionsPlugin) return;
    setPluginPermissionsSaving(true);
    try {
      const result = await api.pluginPatchPermissions(pluginPermissionsPlugin.id, pluginPermissionsDraft);
      const nextGranted = result.granted ?? [];
      const nextConfigured = result.configured === true;
      const targetPluginId = pluginPermissionsPlugin.id;
      const targetEnabled = pluginPermissionsEnableAfterSave && !pluginPermissionsPlugin.enabled;
      const targetPluginName = pluginPermissionsPlugin.name;
      setPluginPermissionsPlugin(null);
      setPluginPermissionsEnableAfterSave(false);
      await refreshPlugins({ force: true, silent: true }).catch(() => {
        // Ignore follow-up refresh failures; the permission save already succeeded.
      });
      if (targetEnabled) {
        await setPluginEnabled(targetPluginId, true);
      }
      showResult(`${targetPluginName}: ${t("settings.pluginPermissionsSaved")} (${nextGranted.length}${nextConfigured ? "" : "*"})`, "success");
    } catch (error) {
      showResult(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setPluginPermissionsSaving(false);
    }
  }

  async function installPluginfile(file: File) {
    setPluginInstallBusy(true);
    try {
      const rawJson = await file.text();
      const parsed = JSON.parse(rawJson) as unknown;
      const result = await api.pluginInstallPluginfile(parsed);
      await refreshPlugins({ force: true, silent: true }).catch(() => {
        // ignore follow-up refresh failures; install already succeeded
      });
      showResult(`${t("settings.pluginInstalled")}: ${result.plugin.name}`, "success");
    } catch (error) {
      showResult(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setPluginInstallBusy(false);
      if (pluginInstallInputRef.current) {
        pluginInstallInputRef.current.value = "";
      }
    }
  }

  async function exportPluginfile(plugin: PluginDescriptor) {
    try {
      const blob = await api.pluginExportPluginfile(plugin.id);
      await triggerBlobDownload(blob, `${plugin.id}.pluginfile.json`);
      showResult(`${t("settings.pluginfileExported")}: ${plugin.name}`, "success");
    } catch (error) {
      showResult(error instanceof Error ? error.message : String(error), "error");
    }
  }

  return {
    pluginSettingsPlugin,
    setPluginSettingsPlugin,
    pluginSettingsDraft,
    setPluginSettingsDraft,
    pluginSettingsLoading,
    pluginSettingsSaving,
    pluginPermissionsPlugin,
    setPluginPermissionsPlugin,
    pluginPermissionsDraft,
    setPluginPermissionsDraft,
    pluginPermissionsSaving,
    pluginPermissionsEnableAfterSave,
    setPluginPermissionsEnableAfterSave,
    pluginInstallBusy,
    pluginInstallInputRef,
    openPluginSettings,
    savePluginSettings,
    openPluginPermissions,
    savePluginPermissions,
    installPluginfile,
    exportPluginfile
  };
}
