import { useEffect, useMemo, useRef, useState } from "react";
import { isPluginDevAutoRefreshEnabled, PluginSlotMount, setPluginDevAutoRefreshEnabled, usePlugins } from "../plugins/PluginHost";
import { api } from "../../shared/api";
import { useI18n } from "../../shared/i18n";
import { triggerBlobDownload } from "../../shared/download";
import { pickLoadedModelId } from "../../shared/modelSelection";
import { useDataCatalogRefresh } from "../../shared/useDataCatalogRefresh";
import { buildManagedBackendCommand, defaultManagedBackendConfig, defaultManagedBackendLlamaCppOptions, normalizeManagedBackends, parseManagedBackendCommand, resolveManagedBackendBaseUrl } from "../../shared/managedBackends";
import type { ApiParamPolicy, AppSettings, ManagedBackendConfig, ManagedBackendLogEntry, ManagedBackendRuntimeState, McpDiscoveredTool, McpServerConfig, McpServerTestResult, PluginDescriptor, PromptBlock, PromptTemplates, ProviderModel, ProviderProfile, SamplerConfig } from "../../shared/types/contracts";
import { FieldLabel, InputField, SelectField, TextareaField, ToggleSwitch } from "./components/FormControls";
import { ModalShell } from "../../components/ModalShell";
import { IconButton } from "../../components/IconButton";
import { Button } from "../../components/Button";
import { EmptyState, Notice } from "../../components/Panels";
import { SettingsSidebar } from "./components/SettingsSidebar";
import { ManagedBackendsSettings } from "./components/ManagedBackendsSettings";
import { ProviderSettings } from "./components/ProviderSettings";
import { CharacterEngineSettings } from "./components/CharacterEngineSettings";
import { ProviderEditorModal, type ProviderEditorStep } from "./components/ProviderEditorModal";
import { LlamaCppQuickSetup } from "../../components/LlamaCppQuickSetup";
import { WallpaperThemePanel } from "./components/WallpaperThemePanel";
import { RuntimeTuningSettings } from "./components/RuntimeTuningSettings";
import { SpeechToTextSettings } from "./components/SpeechToTextSettings";
import { TextToSpeechSettings } from "./components/TextToSpeechSettings";
import { ComfyUiSettings } from "./components/ComfyUiSettings";
import { SettingRow, SettingsGroup, SettingSlider } from "./components/SettingRow";
import { DataSettings } from "./components/DataSettings";
import { SamplerPresetSettings } from "./components/SamplerPresetSettings";
import { LocalModelsSetup } from "../../components/LocalModelsSetup";
import { LegacyScreen } from "../legacy/public";
import { buildSettingsNavigation, DEFAULT_PROMPT_STACK, DEFAULT_SCENE_FIELD_VISIBILITY, PROMPT_STACK_COLORS, type SettingsCategory } from "./config";
import { buildPluginPermissionDraft, buildPluginSettingsDraft, hasHighRiskPluginPermissions, normalizeApiParamPolicy, normalizePromptStack, pluginPermissionDescription, pluginPermissionTone, promptBlockLabel, scrollToSettingsSection, sanitizePluginSettingsFieldValue } from "./utils";
import { useInitialSettingsNavigation } from "./hooks/useInitialSettingsNavigation";
import { useProviderDraft } from "./hooks/useProviderDraft";
import { applyWallpaperThemePalette, clearWallpaperTheme, generateWallpaperThemePalette, isWallpaperThemeEnabled, readWallpaperThemePalette, setWallpaperThemeEnabled, storeWallpaperThemePalette } from "../../shared/wallpaperTheme";
function clampInteger(raw: string, fallback: number, min: number, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function clampDecimal(raw: string, fallback: number, min: number, max: number, precision = 2): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Number(Math.max(min, Math.min(max, parsed)).toFixed(precision));
}

async function prepareSimpleModeWallpaper(file: File, t: (key: any) => string): Promise<string> {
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

export function SettingsScreen({
  initialCategory,
  initialSectionId,
  initialTargetLabel,
  onInitialViewHandled,
  initialLegacyAgentThreadId,
  onInitialLegacyAgentThreadHandled,
  isActive = true
}: {
  initialCategory?: string;
  initialSectionId?: string;
  initialTargetLabel?: string;
  onInitialViewHandled?: () => void;
  initialLegacyAgentThreadId?: string | null;
  onInitialLegacyAgentThreadHandled?: () => void;
  isActive?: boolean;
} = {}) {
  const { t } = useI18n();
  const { catalog: pluginCatalog, plugins, loading: pluginsLoading, error: pluginError, setPluginEnabled, refresh: refreshPlugins, pendingPluginStates } = usePlugins();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [providerResult, setProviderResult] = useState("");
  const [resultVariant, setResultVariant] = useState<"info" | "success" | "error">("info");
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [translateModels, setTranslateModels] = useState<ProviderModel[]>([]);
  const [ragModels, setRagModels] = useState<ProviderModel[]>([]);
  const [ragRerankModels, setRagRerankModels] = useState<ProviderModel[]>([]);
  const [compressModels, setCompressModels] = useState<ProviderModel[]>([]);
  const [managedBackendStates, setManagedBackendStates] = useState<ManagedBackendRuntimeState[]>([]);
  const [managedBackendLogsFor, setManagedBackendLogsFor] = useState<ManagedBackendConfig | null>(null);
  const [managedBackendLogs, setManagedBackendLogs] = useState<ManagedBackendLogEntry[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [selectedModelId, setSelectedModelId] = useState("");

  const pluginThemes = useMemo(() => {
    return plugins
      .flatMap((plugin) => plugin.themes.map((theme) => ({
        id: `${plugin.id}:${theme.id}`,
        label: theme.label,
        description: theme.description,
        pluginId: plugin.id,
        pluginName: plugin.name,
        pluginSource: plugin.source,
        themeId: theme.id,
        base: theme.base,
        order: theme.order,
        variables: theme.variables
      })))
      .sort((a, b) => {
        if (a.pluginSource !== b.pluginSource) {
          return a.pluginSource === "bundled" ? -1 : 1;
        }
        if (a.pluginName !== b.pluginName) {
          return a.pluginName.localeCompare(b.pluginName);
        }
        if (a.order !== b.order) {
          return a.order - b.order;
        }
        return a.label.localeCompare(b.label);
      });
  }, [plugins]);
  const managedBackends = useMemo(() => normalizeManagedBackends(settings?.managedBackends), [settings?.managedBackends]);
  const managedBackendStateMap = useMemo(() => new Map(managedBackendStates.map((item) => [item.backendId, item])), [managedBackendStates]);

  const [providerEditor, setProviderEditor] = useState<{ mode: "add" | "edit"; step: ProviderEditorStep } | null>(null);
  const providerDraft = useProviderDraft({
    providers,
    t,
    showResult,
    runAction: runSettingsAction,
    onSaved: (saved, list) => {
      setProviders(list);
      if (!settingsRef.current?.activeProviderId) setSelectedProviderId(saved.id);
    },
    onPresetApplied: (preset) => {
      if (preset.key === "openai") void patchApiParamPolicy({ openai: { sendSampler: false } });
    }
  });

  const [activeCategory, setActiveCategory] = useState<SettingsCategory>("connection");
  const [mcpServersDraft, setMcpServersDraft] = useState<McpServerConfig[]>([]);
  const [mcpDirty, setMcpDirty] = useState(false);
  const [testingMcpId, setTestingMcpId] = useState<string | null>(null);
  const [mcpTestResults, setMcpTestResults] = useState<Record<string, McpServerTestResult | undefined>>({});
  const [mcpImportSource, setMcpImportSource] = useState("");
  const [mcpImportLoading, setMcpImportLoading] = useState(false);
  const [mcpDiscoveredTools, setMcpDiscoveredTools] = useState<McpDiscoveredTool[]>([]);
  const [mcpDiscoveryLoading, setMcpDiscoveryLoading] = useState(false);
  const [koboldBansInput, setKoboldBansInput] = useState("");
  const [draggedPromptBlockId, setDraggedPromptBlockId] = useState<string | null>(null);
  const [pluginDevAutoRefresh, setPluginDevAutoRefresh] = useState<boolean>(isPluginDevAutoRefreshEnabled());
  const [pluginSettingsPlugin, setPluginSettingsPlugin] = useState<PluginDescriptor | null>(null);
  const [pluginSettingsDraft, setPluginSettingsDraft] = useState<Record<string, string | number | boolean>>({});
  const [pluginSettingsLoading, setPluginSettingsLoading] = useState(false);
  const [pluginSettingsSaving, setPluginSettingsSaving] = useState(false);
  const [pluginPermissionsPlugin, setPluginPermissionsPlugin] = useState<PluginDescriptor | null>(null);
  const [pluginPermissionsDraft, setPluginPermissionsDraft] = useState<Record<string, boolean>>({});
  const [pluginPermissionsSaving, setPluginPermissionsSaving] = useState(false);
  const [pluginPermissionsEnableAfterSave, setPluginPermissionsEnableAfterSave] = useState(false);
  const [pluginInstallBusy, setPluginInstallBusy] = useState(false);
  const [wallpaperThemeEnabled, setWallpaperThemeEnabledState] = useState(isWallpaperThemeEnabled);
  const [wallpaperThemePalette, setWallpaperThemePalette] = useState(readWallpaperThemePalette);
  const [wallpaperThemeGenerating, setWallpaperThemeGenerating] = useState(false);
  const pluginInstallInputRef = useRef<HTMLInputElement | null>(null);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);
  const [managedBackendImportCommands, setManagedBackendImportCommands] = useState<Record<string, string>>({});
  const [settingsSaveState, setSettingsSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [settingsActionBusy, setSettingsActionBusy] = useState(false);
  const settingsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsRequestIdRef = useRef(0);
  const wallpaperPatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wallpaperPatchDraftRef = useRef<Partial<AppSettings>>({});
  const managedBackendsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const managedBackendsDraftRef = useRef<ManagedBackendConfig[]>([]);
  useEffect(() => {
    void Promise.all([api.settingsGet(), api.providerList()])
      .then(([s, p]) => {
        setSettings(s);
        setMcpServersDraft(Array.isArray(s.mcpServers) ? s.mcpServers : []);
        setMcpDiscoveredTools(Array.isArray(s.mcpDiscoveredTools) ? s.mcpDiscoveredTools : []);
        setMcpDirty(false);
        setProviders(p);
        if (s.activeProviderId) setSelectedProviderId(s.activeProviderId);
        if (s.activeModel) setSelectedModelId(s.activeModel);
      })
      .catch((error) => showResult(error instanceof Error ? error.message : String(error), "error"));
  }, []);
  useEffect(() => {
    const handleSettingsChange = (event: Event) => {
      const next = (event as CustomEvent<AppSettings>).detail;
      if (!next || typeof next !== "object") return;
      const previous = settingsRef.current;
      setSettings(next);
      // The active model may have been switched from Chat or Writer while Settings stayed mounted.
      if (previous && (previous.activeProviderId !== next.activeProviderId || previous.activeModel !== next.activeModel)) {
        setSelectedProviderId(next.activeProviderId || "");
        setSelectedModelId(next.activeModel || "");
      }
    };
    window.addEventListener("settings-change", handleSettingsChange);
    return () => window.removeEventListener("settings-change", handleSettingsChange);
  }, []);
  useEffect(() => {
    if (!window.electronAPI?.listManagedBackends) return;
    let active = true;
    void window.electronAPI.listManagedBackends().then((states) => {
      if (active) setManagedBackendStates(states);
    }).catch(() => {});
    const unsubscribe = window.electronAPI.onManagedBackendsUpdate?.((states) => {
      if (active) setManagedBackendStates(states);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!managedBackendLogsFor || !window.electronAPI?.getManagedBackendLogs) return;
    void window.electronAPI.getManagedBackendLogs(managedBackendLogsFor.id).then(setManagedBackendLogs).catch(() => {});
  }, [managedBackendStates, managedBackendLogsFor]);

  useInitialSettingsNavigation({
    ready: Boolean(settings),
    activeCategory,
    setActiveCategory,
    initialCategory,
    initialSectionId,
    initialTargetLabel,
    onHandled: onInitialViewHandled
  });

  useEffect(() => {
    return () => {
      if (settingsSaveTimerRef.current) {
        clearTimeout(settingsSaveTimerRef.current);
      }
      if (wallpaperPatchTimerRef.current) {
        clearTimeout(wallpaperPatchTimerRef.current);
      }
      if (managedBackendsSaveTimerRef.current) {
        clearTimeout(managedBackendsSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    managedBackendsDraftRef.current = managedBackends;
  }, [managedBackends]);

  function showResult(text: string, variant: "info" | "success" | "error" = "info") {
    setProviderResult(text);
    setResultVariant(variant);
  }

  async function runSettingsAction(action: () => Promise<void>) {
    if (settingsActionBusy) return;
    setSettingsActionBusy(true);
    try { await action(); } catch (error) {
      showResult(error instanceof Error ? error.message : String(error), "error");
    } finally { setSettingsActionBusy(false); }
  }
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

  function openProviderEditor(provider?: ProviderProfile) {
    setProviderResult("");
    if (provider) {
      providerDraft.loadProfile(provider);
      setProviderEditor({ mode: "edit", step: "form" });
    } else {
      setProviderEditor({ mode: "add", step: "presets" });
    }
  }

  async function saveProviderDraft() {
    if (await providerDraft.save()) setProviderEditor(null);
  }

  async function patch(next: Partial<AppSettings>) {
    const requestId = ++settingsRequestIdRef.current;
    setSettingsSaveState("saving");
    try {
      const updated = await api.settingsUpdate(next);
      if (requestId !== settingsRequestIdRef.current) return;
      setSettings(updated);
      window.dispatchEvent(new CustomEvent("settings-change", { detail: updated }));
      if (next.theme !== undefined || next.pluginThemeId !== undefined) {
        window.dispatchEvent(new CustomEvent("theme-change", { detail: updated }));
      }
      if (
        next.fontScale !== undefined
        || next.density !== undefined
        || next.simpleModeWallpaper !== undefined
        || next.simpleModeWallpaperDim !== undefined
        || next.simpleModeWallpaperBlur !== undefined
        || next.simpleModeWallpaperPosition !== undefined
      ) {
        window.dispatchEvent(new CustomEvent("display-settings-change", {
          detail: {
            fontScale: updated.fontScale,
            density: updated.density,
            simpleModeWallpaper: updated.simpleModeWallpaper,
            simpleModeWallpaperDim: updated.simpleModeWallpaperDim,
            simpleModeWallpaperBlur: updated.simpleModeWallpaperBlur,
            simpleModeWallpaperPosition: updated.simpleModeWallpaperPosition
          }
        }));
      }
      setSettingsSaveState("saved");
      if (settingsSaveTimerRef.current) {
        clearTimeout(settingsSaveTimerRef.current);
      }
      settingsSaveTimerRef.current = setTimeout(() => {
        setSettingsSaveState("idle");
        settingsSaveTimerRef.current = null;
      }, 1600);
    } catch (error) {
      if (requestId !== settingsRequestIdRef.current) return;
      setSettingsSaveState("error");
      showResult(error instanceof Error ? error.message : String(error), "error");
    }
  }

  function queueWallpaperPatch(next: Partial<AppSettings>) {
    if (!settings) return;
    wallpaperPatchDraftRef.current = { ...wallpaperPatchDraftRef.current, ...next };
    const optimistic = { ...settings, ...wallpaperPatchDraftRef.current };
    setSettings(optimistic);
    window.dispatchEvent(new CustomEvent("display-settings-change", {
      detail: {
        fontScale: optimistic.fontScale,
        density: optimistic.density,
        simpleModeWallpaper: optimistic.simpleModeWallpaper,
        simpleModeWallpaperDim: optimistic.simpleModeWallpaperDim,
        simpleModeWallpaperBlur: optimistic.simpleModeWallpaperBlur,
        simpleModeWallpaperPosition: optimistic.simpleModeWallpaperPosition
      }
    }));
    setSettingsSaveState("saving");
    if (wallpaperPatchTimerRef.current) clearTimeout(wallpaperPatchTimerRef.current);
    wallpaperPatchTimerRef.current = setTimeout(() => {
      const queued = wallpaperPatchDraftRef.current;
      wallpaperPatchDraftRef.current = {};
      wallpaperPatchTimerRef.current = null;
      void patch(queued);
    }, 180);
  }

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

  function handleThemeModeChange(nextValue: string) {
    if (!settings) return;
    const nextTheme = nextValue as AppSettings["theme"];
    if (nextTheme === "custom") {
      const fallbackThemeId = settings.pluginThemeId || pluginThemes[0]?.id || null;
      void patch({
        theme: "custom",
        pluginThemeId: fallbackThemeId
      });
      return;
    }
    void patch({ theme: nextTheme });
  }

  function applyPluginTheme(themeId: string) {
    void patch({
      theme: "custom",
      pluginThemeId: themeId
    });
  }

  async function saveManagedBackends(nextBackends: ManagedBackendConfig[]) {
    if (!settings) return;
    setSettingsSaveState("saving");
    try {
      const updated = await api.settingsUpdate({ managedBackends: nextBackends });
      setSettings(updated);
      window.dispatchEvent(new CustomEvent("settings-change", { detail: updated }));
      managedBackendsDraftRef.current = normalizeManagedBackends(updated.managedBackends);
      setSettingsSaveState("saved");
      if (settingsSaveTimerRef.current) {
        clearTimeout(settingsSaveTimerRef.current);
      }
      settingsSaveTimerRef.current = setTimeout(() => {
        setSettingsSaveState("idle");
        settingsSaveTimerRef.current = null;
      }, 1600);
    } catch (error) {
      setSettingsSaveState("error");
      showResult(error instanceof Error ? error.message : String(error), "error");
    }
  }

  function scheduleManagedBackendsSave(nextBackends: ManagedBackendConfig[]) {
    if (managedBackendsSaveTimerRef.current) {
      clearTimeout(managedBackendsSaveTimerRef.current);
    }
    managedBackendsSaveTimerRef.current = setTimeout(() => {
      managedBackendsSaveTimerRef.current = null;
      void saveManagedBackends(nextBackends);
    }, 420);
  }

  function addManagedBackend() {
    if (managedBackendsSaveTimerRef.current) {
      clearTimeout(managedBackendsSaveTimerRef.current);
      managedBackendsSaveTimerRef.current = null;
    }
    const base = managedBackendsDraftRef.current;
    const next = [...base, defaultManagedBackendConfig(base.length + 1)];
    managedBackendsDraftRef.current = next;
    void saveManagedBackends(next);
  }

  function updateManagedBackend(backendId: string, patchData: Partial<ManagedBackendConfig>) {
    const base = managedBackendsDraftRef.current;
    const next = base.map((backend) => {
      if (backend.id !== backendId) return backend;
      const merged: ManagedBackendConfig = {
        ...backend,
        ...patchData,
        llamacpp: {
          ...(backend.llamacpp || defaultManagedBackendLlamaCppOptions()),
          ...(patchData.llamacpp || {})
        },
        koboldcpp: {
          ...(backend.koboldcpp || defaultManagedBackendConfig().koboldcpp!),
          ...(patchData.koboldcpp || {})
        },
        ollama: {
          ...(backend.ollama || defaultManagedBackendConfig().ollama!),
          ...(patchData.ollama || {})
        }
      };
      const derivesBaseUrl = Boolean(patchData.llamacpp || patchData.koboldcpp || patchData.ollama || patchData.backendKind);
      const normalized = derivesBaseUrl ? { ...merged, baseUrl: "" } : merged;
      return { ...normalized, baseUrl: normalized.baseUrl.trim() || resolveManagedBackendBaseUrl(normalized) };
    });
    managedBackendsDraftRef.current = next;
    scheduleManagedBackendsSave(next);
  }

  function removeManagedBackend(backendId: string) {
    if (managedBackendsSaveTimerRef.current) {
      clearTimeout(managedBackendsSaveTimerRef.current);
      managedBackendsSaveTimerRef.current = null;
    }
    const base = managedBackendsDraftRef.current;
    const next = base.filter((backend) => backend.id !== backendId);
    managedBackendsDraftRef.current = next;
    void saveManagedBackends(next);
  }

  async function startManagedBackend(backend: ManagedBackendConfig) {
    if (!window.electronAPI?.startManagedBackend) {
      showResult("Managed backends require Electron runtime", "error");
      return;
    }
    try {
      await window.electronAPI.startManagedBackend(backend);
      showResult(`${backend.name}: started`, "success");
      await loadModels().catch(() => undefined);
    } catch (error) {
      showResult(error instanceof Error ? error.message : String(error), "error");
    }
  }

  async function stopManagedBackend(backendId: string) {
    if (!window.electronAPI?.stopManagedBackend) return;
    try {
      await window.electronAPI.stopManagedBackend(backendId);
      showResult("Managed backend stopped", "success");
      await loadModels().catch(() => undefined);
    } catch (error) {
      showResult(error instanceof Error ? error.message : String(error), "error");
    }
  }

  async function openManagedBackendLogs(backend: ManagedBackendConfig) {
    if (!window.electronAPI?.getManagedBackendLogs) return;
    setManagedBackendLogsFor(backend);
    try {
      const logs = await window.electronAPI.getManagedBackendLogs(backend.id);
      setManagedBackendLogs(logs);
    } catch (error) {
      setManagedBackendLogs([]);
      showResult(error instanceof Error ? error.message : String(error), "error");
    }
  }

  function applyManagedBackendCommand(backend: ManagedBackendConfig) {
    const raw = String(managedBackendImportCommands[backend.id] || "").trim();
    if (!raw) return;
    const parsed = parseManagedBackendCommand(raw, backend.backendKind);
    if (!parsed) {
      showResult(t("settings.commandImportFailed"), "error");
      return;
    }
    updateManagedBackend(backend.id, parsed);
    setManagedBackendImportCommands((current) => ({ ...current, [backend.id]: "" }));
    showResult(t("settings.commandImported"), "success");
  }

  async function patchSceneFieldVisibility(next: Partial<AppSettings["sceneFieldVisibility"]>) {
    if (!settings) return;
    const merged: AppSettings["sceneFieldVisibility"] = {
      ...DEFAULT_SCENE_FIELD_VISIBILITY,
      ...(settings.sceneFieldVisibility || {}),
      ...next
    };
    await patch({ sceneFieldVisibility: merged });
  }

  async function reset() {
    if (!window.confirm(t("settings.confirmResetAll"))) return;
    await runSettingsAction(async () => {
      const defaults = await api.settingsReset();
      setSettings(defaults);
      ["settings-change", "onboarding-reset"].forEach((name) => {
        window.dispatchEvent(new CustomEvent(name, { detail: defaults }));
      });
      showResult(t("settings.settingsResetDone"), "success");
    });
  }
  useDataCatalogRefresh(["providers"], () => { api.providerList().then(setProviders).catch(() => undefined); });
  async function loadModels() {
    if (!selectedProviderId) { showResult(t("settings.selectProviderFirst"), "error"); return; }
    try {
      const list = await api.providerFetchModels(selectedProviderId);
      setModels(list);
      setSelectedModelId((prev) => pickLoadedModelId(list, prev, activeModelForProvider(selectedProviderId)));
      showResult(
        list.length ? `${t("settings.modelsLoaded")}: ${list.length}` : t("settings.noModelsReturned"),
        list.length ? "success" : "info"
      );
    } catch (error) { showResult(`${t("settings.loadModelsFailed")}: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  }

  async function loadCompressModels() {
    const pid = settings?.compressProviderId;
    if (!pid) return;
    try {
      const list = await api.providerFetchModels(pid);
      setCompressModels(list);
    } catch { /* ignore */ }
  }

  async function loadTranslateModels(providerId?: string | null) {
    const pid = providerId ?? settings?.translateProviderId;
    if (!pid) {
      setTranslateModels([]);
      return;
    }
    try {
      const list = await api.providerFetchModels(pid);
      setTranslateModels(list);
    } catch {
      setTranslateModels([]);
    }
  }

  async function loadRagModels(providerId?: string | null) {
    const pid = providerId ?? settings?.ragProviderId;
    if (!pid) {
      setRagModels([]);
      return;
    }
    try {
      const list = await api.providerFetchModels(pid);
      setRagModels(list);
    } catch {
      setRagModels([]);
    }
  }

  async function loadRagRerankModels(providerId?: string | null) {
    const pid = providerId ?? settings?.ragRerankProviderId;
    if (!pid) {
      setRagRerankModels([]);
      return;
    }
    try {
      const list = await api.providerFetchModels(pid);
      setRagRerankModels(list);
    } catch {
      setRagRerankModels([]);
    }
  }

  // Choosing a model applies it immediately, so the picker never shows a model chat is not using.
  async function applyActiveModel(modelId: string) {
    if (settingsActionBusy) return;
    setSelectedModelId(modelId);
    if (!selectedProviderId || !modelId) return;
    await runSettingsAction(async () => {
      const result = await api.providerActivateModel(selectedProviderId, modelId);
      setSettings(result.settings); setSelectedModelId(result.actualModelId || modelId);
      window.dispatchEvent(new CustomEvent("settings-change", { detail: result.settings }));
      window.dispatchEvent(new CustomEvent("active-model-change", { detail: result.settings }));
      showResult(`${t("settings.activeModelSet")}: ${selectedProviderId} / ${result.activeModelLabel || result.actualModelId || modelId}`, "success");
    });
  }

  async function patchSampler(samplerPatch: Partial<SamplerConfig>) {
    if (!settings) return;
    const newSampler = { ...settings.samplerConfig, ...samplerPatch };
    await patch({ samplerConfig: newSampler });
  }

  async function patchApiParamPolicy(policyPatch: {
    openai?: Partial<ApiParamPolicy["openai"]>;
    llamaCpp?: Partial<ApiParamPolicy["llamaCpp"]>;
    kobold?: Partial<ApiParamPolicy["kobold"]>;
  }) {
    if (!settings) return;
    const currentPolicy = normalizeApiParamPolicy(settings.apiParamPolicy);
    const nextPolicy: ApiParamPolicy = {
      openai: {
        ...currentPolicy.openai,
        ...(policyPatch.openai ?? {})
      },
      llamaCpp: {
        ...currentPolicy.llamaCpp,
        ...(policyPatch.llamaCpp ?? {})
      },
      kobold: {
        ...currentPolicy.kobold,
        ...(policyPatch.kobold ?? {})
      }
    };
    await patch({ apiParamPolicy: nextPolicy });
  }

  async function savePromptStack(nextStack: PromptBlock[]) {
    const normalized = normalizePromptStack(nextStack);
    await patch({ promptStack: normalized });
  }

  function togglePromptBlock(blockId: string) {
    const next = orderedPromptStack.map((block) => (
      block.id === blockId ? { ...block, enabled: !block.enabled } : block
    ));
    void savePromptStack(next);
  }

  function movePromptBlock(dragId: string, dropId: string) {
    if (!dragId || dragId === dropId) return;
    const next = [...orderedPromptStack];
    const from = next.findIndex((block) => block.id === dragId);
    const to = next.findIndex((block) => block.id === dropId);
    if (from < 0 || to < 0 || from === to) return;
    const [removed] = next.splice(from, 1);
    next.splice(to, 0, removed);
    void savePromptStack(next.map((block, index) => ({ ...block, order: index + 1 })));
  }

  function updatePromptBlockContent(blockId: string, content: string) {
    const next = orderedPromptStack.map((block) => (
      block.id === blockId ? { ...block, content } : block
    ));
    void savePromptStack(next);
  }

  function readToolStates(): Record<string, boolean> {
    const raw = settings?.mcpToolStates;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "boolean") out[key] = value;
    }
    return out;
  }

  async function discoverMcpFunctions() {
    setMcpDiscoveryLoading(true);
    try {
      const discovered = await api.settingsDiscoverMcpTools();
      const currentStates = readToolStates();
      const mergedStates: Record<string, boolean> = { ...currentStates };
      for (const tool of discovered.tools || []) {
        if (!(tool.callName in mergedStates)) {
          mergedStates[tool.callName] = true;
        }
      }
      const updated = await api.settingsUpdate({
        mcpDiscoveredTools: discovered.tools || [],
        mcpToolStates: mergedStates
      });
      setSettings(updated);
      setMcpDiscoveredTools(Array.isArray(updated.mcpDiscoveredTools) ? updated.mcpDiscoveredTools : []);
      showResult(`${t("settings.mcpFunctionsLoaded")}: ${(discovered.tools || []).length}`, "success");
    } catch (err) {
      showResult(`${t("settings.mcpFunctionsLoadFail")}: ${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setMcpDiscoveryLoading(false);
    }
  }

  async function setToolEnabled(callName: string, enabled: boolean) {
    try {
      const states = readToolStates();
      const updated = await api.settingsUpdate({
        mcpToolStates: { ...states, [callName]: enabled }
      });
      setSettings(updated);
    } catch (err) {
      showResult(`${t("settings.mcpFunctionsLoadFail")}: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  function addMcpServer() {
    const id = `mcp-${Date.now()}`;
    setMcpServersDraft((prev) => [
      ...prev,
      {
        id,
        name: `MCP ${prev.length + 1}`,
        command: "",
        args: "",
        env: "",
        enabled: true,
        timeoutMs: 15000
      }
    ]);
    setMcpDirty(true);
  }

  function updateMcpServer(id: string, patchData: Partial<McpServerConfig>) {
    setMcpServersDraft((prev) => prev.map((server) => (server.id === id ? { ...server, ...patchData } : server)));
    setMcpDirty(true);
  }

  function removeMcpServer(id: string) {
    setMcpServersDraft((prev) => prev.filter((server) => server.id !== id));
    setMcpTestResults((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setMcpDirty(true);
  }

  async function saveMcpServers() {
    await patch({ mcpServers: mcpServersDraft });
    setMcpDirty(false);
    showResult(t("settings.mcpSaved"), "success");
    await discoverMcpFunctions();
  }

  async function importMcpServers() {
    const source = mcpImportSource.trim();
    if (!source) {
      showResult(t("settings.mcpImportEmpty"), "error");
      return;
    }
    setMcpImportLoading(true);
    try {
      const result = await api.settingsImportMcpSource(source);
      const incoming = result.servers || [];
      setMcpServersDraft((prev) => {
        const byId = new Map(prev.map((server) => [server.id, server]));
        for (const server of incoming) {
          byId.set(server.id, server);
        }
        return Array.from(byId.values());
      });
      setMcpDirty(true);
      showResult(`${t("settings.mcpImportSuccess")}: ${incoming.length}`, "success");
    } catch (err) {
      showResult(`${t("settings.mcpImportFail")}: ${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setMcpImportLoading(false);
    }
  }

  async function testMcpServer(server: McpServerConfig, resultKey: string) {
    setTestingMcpId(resultKey);
    try {
      const result = await api.settingsTestMcpServer(server);
      setMcpTestResults((prev) => ({ ...prev, [resultKey]: result }));
    } catch (err) {
      setMcpTestResults((prev) => ({
        ...prev,
        [resultKey]: { ok: false, tools: [], error: err instanceof Error ? err.message : String(err) }
      }));
    } finally {
      setTestingMcpId(null);
    }
  }

  function changeInterfaceLanguage(lang: "en" | "ru" | "zh" | "ja") {
    patch({ interfaceLanguage: lang });
    window.dispatchEvent(new CustomEvent("locale-change", { detail: lang }));
  }

  function activeModelForProvider(id: string) {
    return settingsRef.current?.activeProviderId === id ? settingsRef.current.activeModel : null;
  }

  // Auto-load models when provider selection changes in settings
  useEffect(() => {
    if (!selectedProviderId) { setModels([]); setSelectedModelId(""); return; }
    api.providerFetchModels(selectedProviderId)
      .then((list) => {
        setModels(list);
        setSelectedModelId((prev) => pickLoadedModelId(list, prev, activeModelForProvider(selectedProviderId)));
      })
      .catch(() => {
        setModels([]);
        setSelectedModelId("");
      });
  }, [selectedProviderId]);

  // Auto-load compress models when compress provider changes
  useEffect(() => {
    if (!settings?.compressProviderId) { setCompressModels([]); return; }
    api.providerFetchModels(settings.compressProviderId)
      .then((list) => setCompressModels(list))
      .catch(() => setCompressModels([]));
  }, [settings?.compressProviderId]);

  // Auto-load translate models when translate provider changes
  useEffect(() => {
    if (!settings?.translateProviderId) {
      setTranslateModels([]);
      return;
    }
    void loadTranslateModels(settings.translateProviderId);
  }, [settings?.translateProviderId]);

  // Auto-load RAG models when RAG provider changes
  useEffect(() => {
    if (!settings?.ragProviderId) {
      setRagModels([]);
      return;
    }
    void loadRagModels(settings.ragProviderId);
  }, [settings?.ragProviderId]);

  // Auto-load reranker models when reranker provider changes
  useEffect(() => {
    if (!settings?.ragRerankProviderId) {
      setRagRerankModels([]);
      return;
    }
    void loadRagRerankModels(settings.ragRerankProviderId);
  }, [settings?.ragRerankProviderId]);

  useEffect(() => {
    if (!settings) return;
    setMcpServersDraft(Array.isArray(settings.mcpServers) ? settings.mcpServers : []);
    setMcpDiscoveredTools(Array.isArray(settings.mcpDiscoveredTools) ? settings.mcpDiscoveredTools : []);
    setMcpDirty(false);
    setMcpTestResults({});
  }, [settings?.mcpServers, settings?.mcpDiscoveredTools]);

  useEffect(() => {
    const raw = settings?.samplerConfig.koboldBannedPhrases;
    if (Array.isArray(raw)) {
      setKoboldBansInput(raw.join(", "));
      return;
    }
    setKoboldBansInput(typeof raw === "string" ? raw : "");
  }, [settings?.samplerConfig.koboldBannedPhrases]);

  function parsePhraseBansInput(raw: string): string[] {
    return raw
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  const toolStates = useMemo(() => {
    const raw = settings?.mcpToolStates;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {} as Record<string, boolean>;
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "boolean") out[key] = value;
    }
    return out;
  }, [settings?.mcpToolStates]);

  const discoveredToolsByServer = useMemo(() => {
    const groups = new Map<string, McpDiscoveredTool[]>();
    for (const tool of mcpDiscoveredTools) {
      const key = tool.serverId || "unknown";
      const list = groups.get(key) || [];
      list.push(tool);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).map(([serverId, tools]) => ({
      serverId,
      serverName: tools[0]?.serverName || serverId,
      tools: [...tools].sort((a, b) => a.toolName.localeCompare(b.toolName))
    }));
  }, [mcpDiscoveredTools]);

  const activeProviderType = useMemo<"openai" | "koboldcpp" | "custom">(() => {
    const activeId = settings?.activeProviderId;
    if (!activeId) return "openai";
    const row = providers.find((provider) => provider.id === activeId);
    return row?.providerType === "koboldcpp" || row?.providerType === "custom" ? row.providerType : "openai";
  }, [providers, settings?.activeProviderId]);
  const toolCallingLocked = activeProviderType === "koboldcpp";
  const apiParamPolicy = useMemo(
    () => normalizeApiParamPolicy(settings?.apiParamPolicy),
    [settings?.apiParamPolicy]
  );
  const activeProvider = useMemo(() => {
    if (!settings?.activeProviderId) return null;
    return providers.find((provider) => provider.id === settings.activeProviderId) ?? null;
  }, [providers, settings?.activeProviderId]);
  const orderedPromptStack = useMemo(
    () => normalizePromptStack(settings?.promptStack),
    [settings?.promptStack]
  );

  const { categoryNav, categorySections } = useMemo(() => buildSettingsNavigation(t), [t]);

  const activeCategoryConfig = categoryNav.find((item) => item.id === activeCategory) ?? categoryNav[0];
  const autosaveProps = { commitMode: "debounced" as const, debounceMs: 420 };
  const autosaveVariant = settingsSaveState === "error" ? "error" : settingsSaveState === "saved" ? "success" : "info";
  const autosaveText = settingsSaveState === "saving"
    ? t("settings.autosaveSaving")
    : settingsSaveState === "saved"
      ? t("settings.autosaveSaved")
      : settingsSaveState === "error"
        ? t("settings.autosaveError")
        : t("settings.autosaveShort");

  if (!settings) {
    return <div className="flex h-full items-center justify-center"><div className="text-sm text-text-tertiary">{t("settings.loading")}</div></div>;
  }

  return (
    <div className="settings-root">
      <SettingsSidebar
        activeProviderName={activeProvider?.name || ""}
        activeModel={settings.activeModel || ""}
        activeCategory={activeCategory}
        categoryNav={categoryNav}
        sections={categorySections[activeCategory]}
        statusText={providerResult || autosaveText}
        statusVariant={providerResult ? resultVariant : autosaveVariant}
        onCategoryChange={setActiveCategory}
        onSectionClick={scrollToSettingsSection}
        onOpenSearch={() => window.dispatchEvent(new CustomEvent("open-settings-search"))}
        t={t}
      />

      <div className="settings-content-area">
        <div className="settings-content-inner">
          <header className="settings-workbench-header">
            <h1 className="settings-workbench-title">{activeCategoryConfig.label}</h1>
            <p className="settings-workbench-desc">{activeCategoryConfig.description}</p>
          </header>

          {activeCategory === "connection" && (
            <ProviderSettings
              settings={settings}
              providers={providers}
              selectedProviderId={selectedProviderId}
              selectedModelId={selectedModelId}
              models={models}
              translateModels={translateModels}
              compressModels={compressModels}
              busy={settingsActionBusy}
              onSelectProvider={setSelectedProviderId}
              onApplyModel={(modelId) => { void applyActiveModel(modelId); }}
              onLoadModels={() => { void loadModels(); }}
              onLoadTranslateModels={() => { void loadTranslateModels(settings.translateProviderId); }}
              onAddProvider={() => openProviderEditor()}
              onEditProvider={openProviderEditor}
              onPatch={(next) => { void patch(next); }}
              t={t}
            />
          )}
          {activeCategory === "characterEngine" && <CharacterEngineSettings settings={settings} providers={providers} onPatch={patch} />}
          {activeCategory === "voice" && (
            <div className="space-y-4">
              <TextToSpeechSettings settings={settings} onPatch={patch} />
              <SpeechToTextSettings settings={settings} onPatch={patch} autosaveProps={autosaveProps} />
            </div>
          )}
          {activeCategory === "backends" && (
            <div className="space-y-4">
              <div id="settings-llama-cpp" className="scroll-mt-24"><LlamaCppQuickSetup /></div>
              <LocalModelsSetup locale={settings.interfaceLanguage || "en"} />
              <ManagedBackendsSettings
              backends={managedBackends}
              runtimeStateById={managedBackendStateMap}
              providers={providers}
              importCommands={managedBackendImportCommands}
              onImportCommandsChange={setManagedBackendImportCommands}
              onAdd={addManagedBackend}
              onUpdate={updateManagedBackend}
              onRemove={removeManagedBackend}
              onStart={startManagedBackend}
              onStop={stopManagedBackend}
              onOpenLogs={openManagedBackendLogs}
              onApplyCommand={applyManagedBackendCommand}
              autosaveProps={autosaveProps}
              t={t}
              />
            </div>
          )}
          {/* ===== INTERFACE ===== */}
          {activeCategory === "interface" && (
            <div className="space-y-4">
              <SettingsGroup id="settings-general" title={t("settings.theme")}>
                  <SettingRow label={t("settings.themeMode")}>
                    <SelectField value={settings.theme} onChange={handleThemeModeChange}>
                      <option value="dark">{t("settings.dark")}</option>
                      <option value="light">{t("settings.light")}</option>
                      <option value="cream-rose">{t("settings.creamRose")}</option>
                      <option value="custom">{t("settings.themePlugin")}</option>
                    </SelectField>
                  </SettingRow>
                  {pluginThemes.length > 0 && (
                    <>
                      <SettingRow label={t("settings.pluginTheme")}>
                        <SelectField value={settings.pluginThemeId || ""} onChange={(v) => applyPluginTheme(v || pluginThemes[0]?.id || "")}>
                          <option value="">{t("settings.selectPluginTheme")}</option>
                          {pluginThemes.map((theme) => (
                            <option key={theme.id} value={theme.id}>{theme.pluginName} · {theme.label}</option>
                          ))}
                        </SelectField>
                      </SettingRow>
                      <div className="settings-theme-grid">
                        {pluginThemes.map((theme) => {
                          const isActive = settings.theme === "custom" && settings.pluginThemeId === theme.id;
                          const accent = theme.variables["--color-accent"] || (theme.base === "light" ? "#1e66f5" : "#8aadf4");
                          const primary = theme.variables["--color-bg-primary"] || (theme.base === "light" ? "#eff1f5" : "#11111b");
                          const secondary = theme.variables["--color-bg-secondary"] || (theme.base === "light" ? "#e6e9ef" : "#181825");
                          const tertiary = theme.variables["--color-bg-tertiary"] || (theme.base === "light" ? "#dce0e8" : "#1e1e2e");
                          const text = theme.variables["--color-text-primary"] || (theme.base === "light" ? "#4c4f69" : "#cdd6f4");
                          const border = theme.variables["--color-border"] || tertiary;

                          return (
                            <button
                              key={theme.id}
                              type="button"
                              onClick={() => applyPluginTheme(theme.id)}
                              className={`settings-theme-card ${isActive ? "is-active" : ""}`}
                            >
                              <div className="settings-theme-card-head">
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-semibold text-text-primary">{theme.label}</div>
                                  <div className="truncate text-[11px] text-text-tertiary">{theme.pluginName}</div>
                                </div>
                                {isActive ? (
                                  <div className="settings-theme-card-check" aria-hidden="true">
                                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                    </svg>
                                  </div>
                                ) : null}
                              </div>
                              <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                                <span className="rounded-full border border-border-subtle bg-bg-primary px-2 py-0.5 text-text-secondary">
                                  {theme.pluginSource === "bundled" ? t("settings.pluginBundled") : t("settings.pluginUser")}
                                </span>
                                <span className="rounded-full border border-border-subtle bg-bg-primary px-2 py-0.5 text-text-secondary">
                                  {theme.base === "light" ? t("settings.light") : t("settings.dark")}
                                </span>
                              </div>
                              <div
                                className="settings-theme-preview mt-3"
                                style={{
                                  background: `linear-gradient(135deg, ${primary} 0%, ${secondary} 58%, ${tertiary} 100%)`,
                                  borderColor: border
                                }}
                              >
                                <div className="settings-theme-preview-bar" style={{ backgroundColor: secondary, borderColor: border }}>
                                  <span className="settings-theme-preview-pill" style={{ backgroundColor: accent, color: theme.base === "light" ? "#eff1f5" : "#11111b" }} />
                                  <span className="settings-theme-preview-line" style={{ backgroundColor: border }} />
                                </div>
                                <div className="settings-theme-preview-body">
                                  <div className="settings-theme-preview-card" style={{ backgroundColor: secondary, borderColor: border }}>
                                    <div className="settings-theme-preview-title" style={{ color: text }} />
                                    <div className="settings-theme-preview-copy" style={{ backgroundColor: border }} />
                                  </div>
                                  <div className="settings-theme-preview-accent" style={{ backgroundColor: accent, color: theme.base === "light" ? "#eff1f5" : "#11111b" }}>
                                    Aa
                                  </div>
                                </div>
                              </div>
                              {theme.description ? (
                                <p className="mt-2 line-clamp-2 text-[11px] leading-5 text-text-tertiary">{theme.description}</p>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {settings.theme === "custom" && pluginThemes.length === 0 && (
                    <p className="settings-group-note">{t("settings.noPluginThemes")}</p>
                  )}
              </SettingsGroup>

              <SettingsGroup
                id="settings-wallpaper"
                title={t("settings.wallpaperTitle")}
                description={t("settings.wallpaperDesc")}
                actions={(
                  <span className={`ui-badge ${settings.simpleModeWallpaper ? "is-accent" : ""}`}>
                    {settings.simpleModeWallpaper ? t("settings.wallpaperActive") : t("settings.wallpaperDefault")}
                  </span>
                )}
              >
                <div className="settings-group-block settings-wallpaper-studio">
                  <div className={`settings-wallpaper-preview ${settings.simpleModeWallpaper ? "has-image" : ""}`}>
                    {settings.simpleModeWallpaper ? (
                      <>
                        <div
                          className="settings-wallpaper-preview-image"
                          style={{
                            backgroundImage: `url(${JSON.stringify(settings.simpleModeWallpaper)})`,
                            backgroundPosition: settings.simpleModeWallpaperPosition,
                            filter: `blur(${settings.simpleModeWallpaperBlur}px)`,
                            transform: `scale(${1 + Math.min(24, settings.simpleModeWallpaperBlur) / 180})`
                          }}
                        />
                        <div className="settings-wallpaper-preview-dim" style={{ opacity: settings.simpleModeWallpaperDim }} />
                      </>
                    ) : null}
                    <div className="settings-wallpaper-preview-ui">
                      <span />
                      <div>
                        <i />
                        <i />
                      </div>
                    </div>
                    <div className="settings-wallpaper-preview-label">Simple Mode</div>
                  </div>
                  <div className="settings-wallpaper-actions">
                    <Button variant="primary" onClick={() => wallpaperInputRef.current?.click()}>
                      {settings.simpleModeWallpaper ? t("settings.wallpaperReplace") : t("settings.wallpaperChoose")}
                    </Button>
                    {settings.simpleModeWallpaper ? (
                      <Button variant="danger" onClick={() => { void handleWallpaperRemove(); }}>{t("settings.wallpaperRemove")}</Button>
                    ) : null}
                    <input
                      ref={wallpaperInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(event) => { void handleWallpaperFile(event.target.files?.[0] || null); }}
                    />
                  </div>
                </div>
                {settings.simpleModeWallpaper ? (
                  <>
                    <SettingRow label={t("settings.wallpaperDim")}>
                      <SettingSlider ariaLabel={t("settings.wallpaperDim")} min={0.15} max={0.9} step={0.05} value={settings.simpleModeWallpaperDim}
                        format={(value) => `${Math.round(value * 100)}%`} onChange={(value) => queueWallpaperPatch({ simpleModeWallpaperDim: value })} />
                    </SettingRow>
                    <SettingRow label={t("settings.wallpaperBlur")}>
                      <SettingSlider ariaLabel={t("settings.wallpaperBlur")} min={0} max={24} step={1} value={settings.simpleModeWallpaperBlur}
                        format={(value) => `${Math.round(value)} px`} onChange={(value) => queueWallpaperPatch({ simpleModeWallpaperBlur: value })} />
                    </SettingRow>
                    <SettingRow label={t("settings.wallpaperPosition")}>
                      <SelectField
                        value={settings.simpleModeWallpaperPosition}
                        onChange={(value) => void patch({ simpleModeWallpaperPosition: value as AppSettings["simpleModeWallpaperPosition"] })}
                      >
                        <option value="top">{t("settings.wallpaperPositionTop")}</option>
                        <option value="center">{t("settings.wallpaperPositionCenter")}</option>
                        <option value="bottom">{t("settings.wallpaperPositionBottom")}</option>
                      </SelectField>
                    </SettingRow>
                    <WallpaperThemePanel
                      enabled={wallpaperThemeEnabled}
                      generating={wallpaperThemeGenerating}
                      palette={wallpaperThemePalette}
                      onToggle={handleWallpaperThemeToggle}
                      onRegenerate={() => { void regenerateWallpaperTheme(); }}
                      t={t}
                    />
                  </>
                ) : null}
              </SettingsGroup>

              <SettingsGroup id="settings-text-language" title={t("settings.textAndLanguage")}>
                <SettingRow label={t("settings.textSize")}>
                  <SettingSlider ariaLabel={t("settings.textSize")} min={0.65} max={1.5} step={0.05} value={settings.fontScale}
                    format={(value) => `${Math.round(value * 100)}%`} onChange={(value) => patch({ fontScale: value })} />
                </SettingRow>
                <SettingRow label={t("settings.interfaceLanguage")}>
                  <SelectField value={settings.interfaceLanguage || "en"} onChange={(v) => changeInterfaceLanguage(v as "en" | "ru" | "zh" | "ja")}>
                    <option value="en">{t("common.english")}</option>
                    <option value="ru">{t("common.russian")}</option>
                    <option value="zh">{t("common.chinese")}</option>
                    <option value="ja">{t("common.japanese")}</option>
                  </SelectField>
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup id="settings-application" title={t("settings.application")}>
                <SettingRow toggle label={t("settings.checkForUpdates")} description={t("settings.checkForUpdatesDesc")}>
                  <ToggleSwitch ariaLabel={t("settings.checkForUpdates")} checked={settings.checkForUpdates !== false} onChange={(e) => { void patch({ checkForUpdates: e.target.checked }); }} />
                </SettingRow>
                <SettingRow toggle label={t("settings.welcomeTour")} description={t("settings.welcomeTourDesc")}>
                  <Button onClick={() => window.dispatchEvent(new Event("welcome-tour-start"))}>{t("settings.welcomeTourStart")}</Button>
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {/* ===== GENERATION ===== */}
          {activeCategory === "generation" && (
            <div className="space-y-4">
              <SettingsGroup id="settings-output-behaviour" title={t("settings.outputBehaviour")}>
                <SettingRow label={t("settings.responseLanguage")}>
                  <InputField value={settings.responseLanguage} onChange={(v) => patch({ responseLanguage: v })} {...autosaveProps} />
                </SettingRow>
                <SettingRow label={t("settings.translateLanguage")}>
                  <InputField value={settings.translateLanguage || settings.responseLanguage || "English"} onChange={(v) => patch({ translateLanguage: v })} {...autosaveProps} />
                </SettingRow>
                <SettingRow label={t("settings.censorship")}>
                  <SelectField value={settings.censorshipMode} onChange={(v) => patch({ censorshipMode: v as AppSettings["censorshipMode"] })}>
                    <option value="Unfiltered">{t("settings.unfiltered")}</option>
                    <option value="Filtered">{t("settings.filtered")}</option>
                  </SelectField>
                </SettingRow>
              </SettingsGroup>
              <RuntimeTuningSettings group="generation" settings={settings} onPatch={(next) => void patch(next)} t={t} />
              <SettingsGroup id="settings-sampler-defaults" title={t("settings.samplerDefaults")}>
                <SettingRow wide label={t("settings.samplerPresets")} description={t("settings.samplerPresetsDesc")}>
                  <SamplerPresetSettings settings={settings} onPatch={patch} />
                </SettingRow>
                {([
                  { key: "temperature" as const, label: t("inspector.temperature"), min: 0, max: 2 },
                  { key: "topP" as const, label: t("inspector.topP"), min: 0, max: 1 },
                  { key: "frequencyPenalty" as const, label: t("inspector.freqPenalty"), min: 0, max: 2 },
                  { key: "presencePenalty" as const, label: t("inspector.presPenalty"), min: 0, max: 2 }
                ]).map(({ key, label, min, max }) => (
                  <SettingRow key={key} label={label}>
                    <SettingSlider ariaLabel={label} min={min} max={max} step={0.05} value={settings.samplerConfig[key]} onChange={(value) => patchSampler({ [key]: value })} />
                  </SettingRow>
                ))}
                <SettingRow label={t("inspector.maxTokens")}>
                  <InputField type="number" value={String(settings.samplerConfig.maxTokens)} onChange={(v) => patchSampler({ maxTokens: clampInteger(v, settings.samplerConfig.maxTokens, 1, 32768) })} {...autosaveProps} />
                </SettingRow>
                <SettingRow label={t("settings.stopSequences")}>
                  <InputField value={(settings.samplerConfig.stop || []).join(", ")} onChange={(v) => patchSampler({ stop: v.split(",").map((s) => s.trim()).filter(Boolean) })} placeholder={t("settings.stopSequencesPlaceholder")} {...autosaveProps} />
                </SettingRow>
                <h4 className="settings-subheading">{t("settings.koboldSampler")}</h4>
                {([
                  { key: "topK" as const, label: "Top-K", min: 0, max: 300, step: 1, fallback: 100 },
                  { key: "topA" as const, label: "Top-A", min: 0, max: 1, step: 0.01, fallback: 0 },
                  { key: "minP" as const, label: "Min-P", min: 0, max: 1, step: 0.01, fallback: 0 },
                  { key: "typical" as const, label: "Typical", min: 0, max: 1, step: 0.01, fallback: 1 },
                  { key: "tfs" as const, label: "TFS", min: 0, max: 1, step: 0.01, fallback: 1 },
                  { key: "nSigma" as const, label: "N-Sigma", min: 0, max: 1, step: 0.01, fallback: 0 },
                  { key: "repetitionPenalty" as const, label: t("settings.koboldRepetitionPenalty"), min: 0, max: 2, step: 0.01, fallback: 1.1 }
                ]).map(({ key, label, min, max, step, fallback }) => (
                  <SettingRow key={key} label={label}>
                    <SettingSlider ariaLabel={label} min={min} max={max} step={step} value={Number(settings.samplerConfig[key] ?? fallback)}
                      format={(value) => (step >= 1 ? String(Math.round(value)) : value.toFixed(2))} onChange={(value) => patchSampler({ [key]: value })} />
                  </SettingRow>
                ))}
                <SettingRow wide label={t("settings.koboldMemoryLabel")}>
                  <TextareaField value={settings.samplerConfig.koboldMemory || ""} onChange={(v) => patchSampler({ koboldMemory: v })} className="h-20 text-xs" placeholder={t("settings.koboldMemoryPlaceholder")} {...autosaveProps} />
                </SettingRow>
                <SettingRow label={t("settings.koboldPhraseBansLabel")}>
                  <InputField value={koboldBansInput} onChange={setKoboldBansInput} onBlur={() => patchSampler({ koboldBannedPhrases: parsePhraseBansInput(koboldBansInput) })} placeholder={t("settings.koboldPhraseBansPlaceholder")} />
                </SettingRow>
                <SettingRow toggle label={t("settings.koboldUseDefaultBadwordsIds")}>
                  <ToggleSwitch ariaLabel={t("settings.koboldUseDefaultBadwordsIds")} checked={settings.samplerConfig.koboldUseDefaultBadwords === true} onChange={(e) => patchSampler({ koboldUseDefaultBadwords: e.target.checked })} />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup id="settings-api-param-forwarding" title={t("settings.apiParamForwarding")} description={t("settings.apiParamForwardingDesc")}>
                <h4 className="settings-subheading is-first">{t("settings.apiParamsOpenAi")}</h4>
                <SettingRow toggle label={t("settings.sendSampler")}>
                  <ToggleSwitch ariaLabel={t("settings.sendSampler")} checked={apiParamPolicy.openai.sendSampler} onChange={(e) => void patchApiParamPolicy({ openai: { sendSampler: e.target.checked } })} />
                </SettingRow>
                <div className="settings-row-columns">
                  {([
                    { key: "temperature" as const, label: t("inspector.temperature") },
                    { key: "topP" as const, label: t("inspector.topP") },
                    { key: "frequencyPenalty" as const, label: t("inspector.freqPenalty") },
                    { key: "presencePenalty" as const, label: t("inspector.presPenalty") },
                    { key: "maxTokens" as const, label: t("inspector.maxTokens") },
                    { key: "stop" as const, label: t("settings.stopSequences") }
                  ]).map((item) => (
                    <SettingRow key={item.key} toggle label={item.label} disabled={!apiParamPolicy.openai.sendSampler}>
                      <ToggleSwitch ariaLabel={item.label} checked={apiParamPolicy.openai[item.key]} disabled={!apiParamPolicy.openai.sendSampler}
                        onChange={(e) => void patchApiParamPolicy({ openai: { ...apiParamPolicy.openai, [item.key]: e.target.checked } })} />
                    </SettingRow>
                  ))}
                </div>
                <h4 className="settings-subheading">{t("settings.apiParamsKobold")}</h4>
                <SettingRow toggle label={t("settings.sendSampler")}>
                  <ToggleSwitch ariaLabel={t("settings.sendSampler")} checked={apiParamPolicy.kobold.sendSampler} onChange={(e) => void patchApiParamPolicy({ kobold: { sendSampler: e.target.checked } })} />
                </SettingRow>
                <div className="settings-row-columns">
                  {([
                    { key: "memory" as const, label: t("settings.koboldMemoryLabel"), disableWhenSamplerOff: false },
                    { key: "maxTokens" as const, label: t("inspector.maxTokens"), disableWhenSamplerOff: true },
                    { key: "temperature" as const, label: t("inspector.temperature"), disableWhenSamplerOff: true },
                    { key: "topP" as const, label: t("inspector.topP"), disableWhenSamplerOff: true },
                    { key: "topK" as const, label: "Top-K", disableWhenSamplerOff: true },
                    { key: "topA" as const, label: "Top-A", disableWhenSamplerOff: true },
                    { key: "minP" as const, label: "Min-P", disableWhenSamplerOff: true },
                    { key: "typical" as const, label: "Typical", disableWhenSamplerOff: true },
                    { key: "tfs" as const, label: "TFS", disableWhenSamplerOff: true },
                    { key: "nSigma" as const, label: "N-Sigma", disableWhenSamplerOff: true },
                    { key: "repetitionPenalty" as const, label: t("settings.koboldRepetitionPenalty"), disableWhenSamplerOff: true },
                    { key: "repetitionPenaltyRange" as const, label: t("settings.koboldRepetitionPenaltyRange"), disableWhenSamplerOff: true },
                    { key: "repetitionPenaltySlope" as const, label: t("settings.koboldRepetitionPenaltySlope"), disableWhenSamplerOff: true },
                    { key: "samplerOrder" as const, label: t("settings.koboldSamplerOrder"), disableWhenSamplerOff: true },
                    { key: "stop" as const, label: t("settings.stopSequences"), disableWhenSamplerOff: true },
                    { key: "phraseBans" as const, label: t("settings.koboldPhraseBansLabel"), disableWhenSamplerOff: true },
                    { key: "useDefaultBadwords" as const, label: t("settings.koboldUseDefaultBadwordsIds"), disableWhenSamplerOff: true }
                  ]).map((item) => {
                    const disabled = item.disableWhenSamplerOff && !apiParamPolicy.kobold.sendSampler;
                    return (
                      <SettingRow key={item.key} toggle label={item.label} disabled={disabled}>
                        <ToggleSwitch ariaLabel={item.label} checked={apiParamPolicy.kobold[item.key]} disabled={disabled}
                          onChange={(e) => void patchApiParamPolicy({ kobold: { ...apiParamPolicy.kobold, [item.key]: e.target.checked } })} />
                      </SettingRow>
                    );
                  })}
                </div>
              </SettingsGroup>
            </div>
          )}

          {/* ===== CONTEXT ===== */}
          {activeCategory === "context" && (
            <div className="space-y-4">
              <SettingsGroup id="settings-context-window" title={t("settings.contextWindow")} description={t("settings.contextDesc")}>
                <SettingRow label={t("settings.contextSize")}>
                  <InputField type="number" value={String(settings.contextWindowSize)} onChange={(v) => patch({ contextWindowSize: clampInteger(v, settings.contextWindowSize, 256, 1048576) })} {...autosaveProps} />
                </SettingRow>
                <SettingRow label={t("settings.contextTailWithSummary")}>
                  <InputField type="number" value={String(settings.contextTailBudgetWithSummaryPercent ?? 35)} onChange={(v) => patch({ contextTailBudgetWithSummaryPercent: clampInteger(v, settings.contextTailBudgetWithSummaryPercent ?? 35, 5, 95) })} {...autosaveProps} />
                </SettingRow>
                <SettingRow label={t("settings.contextTailWithoutSummary")}>
                  <InputField type="number" value={String(settings.contextTailBudgetWithoutSummaryPercent ?? 75)} onChange={(v) => patch({ contextTailBudgetWithoutSummaryPercent: clampInteger(v, settings.contextTailBudgetWithoutSummaryPercent ?? 75, 5, 95) })} {...autosaveProps} />
                </SettingRow>
                <SettingRow toggle label={t("settings.strictGrounding")} description={t("settings.strictGroundingDesc")}>
                  <ToggleSwitch ariaLabel={t("settings.strictGrounding")} checked={settings.strictGrounding !== false} onChange={(e) => patch({ strictGrounding: e.target.checked })} />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup id="settings-chat-behaviour" title={t("settings.conversationBehaviour")}>
                {([
                  { key: "useAlternateGreetings" as const, label: t("settings.altGreetingsRandom"), desc: t("settings.altGreetingsRandomDesc") },
                  { key: "mergeConsecutiveRoles" as const, label: t("settings.mergeRoles"), desc: t("settings.mergeRolesDesc") },
                  { key: "includeReasoningInContext" as const, label: t("settings.includeReasoningInContext"), desc: t("settings.includeReasoningInContextDesc") },
                  { key: "replySuggestionsEnabled" as const, label: t("settings.replySuggestions"), desc: t("settings.replySuggestionsDesc") }
                ]).map((item) => (
                  <SettingRow key={item.key} toggle label={item.label} description={item.desc}>
                    <ToggleSwitch ariaLabel={item.label} checked={settings[item.key] === true} onChange={(e) => patch({ [item.key]: e.target.checked })} />
                  </SettingRow>
                ))}
              </SettingsGroup>
              <RuntimeTuningSettings group="context" settings={settings} onPatch={(next) => void patch(next)} t={t} />
              <SettingsGroup id="settings-scene-fields" title={t("settings.sceneFields")} description={t("settings.sceneFieldsDesc")}>
                <div className="settings-row-columns">
                  {([
                    { key: "dialogueStyle" as const, label: t("inspector.dialogueStyle") },
                    { key: "initiative" as const, label: t("inspector.initiative") },
                    { key: "descriptiveness" as const, label: t("inspector.descriptiveness") },
                    { key: "unpredictability" as const, label: t("inspector.unpredictability") },
                    { key: "emotionalDepth" as const, label: t("inspector.emotionalDepth") }
                  ]).map((item) => (
                    <SettingRow key={item.key} toggle label={item.label}>
                      <ToggleSwitch ariaLabel={item.label} checked={(settings.sceneFieldVisibility?.[item.key] ?? DEFAULT_SCENE_FIELD_VISIBILITY[item.key]) === true}
                        onChange={(e) => { void patchSceneFieldVisibility({ [item.key]: e.target.checked }); }} />
                    </SettingRow>
                  ))}
                </div>
              </SettingsGroup>

              <SettingsGroup id="settings-rag-model" title={t("settings.ragModel")} description={t("settings.ragModelDesc")}>
                <SettingRow label={t("settings.provider")}>
                  <SelectField value={settings.ragProviderId || ""} onChange={(v) => { void patch({ ragProviderId: v || null, ragModel: null }); }}>
                    <option value="">({t("settings.activeModel")})</option>
                    {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </SelectField>
                </SettingRow>
                {settings.ragProviderId && (
                  <SettingRow label={t("chat.model")} aside={<button type="button" onClick={() => void loadRagModels(settings.ragProviderId)} className="setting-inline-button">{t("settings.loadModels")}</button>}>
                    <SelectField value={settings.ragModel || ""} onChange={(v) => patch({ ragModel: v || null })}>
                      <option value="">{t("settings.selectModel")}</option>
                      {ragModels.map((m) => <option key={m.id} value={m.id}>{m.label || m.id}</option>)}
                    </SelectField>
                  </SettingRow>
                )}
                <SettingRow toggle label={t("settings.ragEnableByDefault")}>
                  <ToggleSwitch ariaLabel={t("settings.ragEnableByDefault")} checked={settings.ragEnabledByDefault === true} onChange={(e) => patch({ ragEnabledByDefault: e.target.checked })} />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup id="settings-rag-reranker" title={t("settings.ragReranker")} description={t("settings.ragRerankerDesc")}>
                <SettingRow toggle label={t("settings.ragRerankerEnable")}>
                  <ToggleSwitch ariaLabel={t("settings.ragRerankerEnable")} checked={settings.ragRerankEnabled === true} onChange={(e) => patch({ ragRerankEnabled: e.target.checked })} />
                </SettingRow>
                <SettingRow label={t("settings.provider")} disabled={settings.ragRerankEnabled !== true}>
                  <SelectField value={settings.ragRerankProviderId || ""} onChange={(v) => { void patch({ ragRerankProviderId: v || null, ragRerankModel: null }); }}>
                    <option value="">({t("settings.activeModel")})</option>
                    {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </SelectField>
                </SettingRow>
                {settings.ragRerankProviderId && (
                  <SettingRow label={t("chat.model")} disabled={settings.ragRerankEnabled !== true} aside={<button type="button" onClick={() => void loadRagRerankModels(settings.ragRerankProviderId)} className="setting-inline-button">{t("settings.loadModels")}</button>}>
                    <SelectField value={settings.ragRerankModel || ""} onChange={(v) => patch({ ragRerankModel: v || null })}>
                      <option value="">{t("settings.selectModel")}</option>
                      {ragRerankModels.map((m) => <option key={m.id} value={m.id}>{m.label || m.id}</option>)}
                    </SelectField>
                  </SettingRow>
                )}
                <SettingRow label={t("settings.ragRerankTopN")} disabled={settings.ragRerankEnabled !== true}>
                  <InputField type="number" value={String(settings.ragRerankTopN ?? 40)} onChange={(v) => patch({ ragRerankTopN: clampInteger(v, settings.ragRerankTopN ?? 40, 5, 200) })} {...autosaveProps} />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup id="settings-rag-retrieval" title={t("settings.ragRetrieval")} description={t("settings.ragRetrievalDesc")}>
                <div className="settings-row-columns">
                  <SettingRow label={t("settings.ragTopK")}><InputField type="number" value={String(settings.ragTopK ?? 6)} onChange={(v) => patch({ ragTopK: clampInteger(v, settings.ragTopK ?? 6, 1, 12) })} {...autosaveProps} /></SettingRow>
                  <SettingRow label={t("settings.ragCandidateCount")}><InputField type="number" value={String(settings.ragCandidateCount ?? 80)} onChange={(v) => patch({ ragCandidateCount: clampInteger(v, settings.ragCandidateCount ?? 80, 10, 300) })} {...autosaveProps} /></SettingRow>
                  <SettingRow label={t("settings.ragSimilarityThreshold")}><InputField type="number" value={String(settings.ragSimilarityThreshold ?? 0.15)} onChange={(v) => patch({ ragSimilarityThreshold: clampDecimal(v, settings.ragSimilarityThreshold ?? 0.15, -1, 1, 2) })} {...autosaveProps} /></SettingRow>
                  <SettingRow label={t("settings.ragMaxContextTokens")}><InputField type="number" value={String(settings.ragMaxContextTokens ?? 900)} onChange={(v) => patch({ ragMaxContextTokens: clampInteger(v, settings.ragMaxContextTokens ?? 900, 200, 4000) })} {...autosaveProps} /></SettingRow>
                  <SettingRow label={t("settings.ragChunkSize")}><InputField type="number" value={String(settings.ragChunkSize ?? 1200)} onChange={(v) => patch({ ragChunkSize: clampInteger(v, settings.ragChunkSize ?? 1200, 300, 8000) })} {...autosaveProps} /></SettingRow>
                  <SettingRow label={t("settings.ragChunkOverlap")}><InputField type="number" value={String(settings.ragChunkOverlap ?? 220)} onChange={(v) => patch({ ragChunkOverlap: clampInteger(v, settings.ragChunkOverlap ?? 220, 0, 3000) })} {...autosaveProps} /></SettingRow>
                </div>
              </SettingsGroup>
            </div>
          )}

          {/* ===== PROMPTS ===== */}
          {activeCategory === "prompts" && (
            <div className="space-y-4">
              <SettingsGroup id="settings-prompt-templates" title={t("settings.promptTemplates")} description={t("settings.promptTemplatesDesc")}>
                  {([
                    { key: "jailbreak" as const, label: t("prompt.jailbreak"), desc: t("prompt.jailbreakDesc") },
                    { key: "compressSummary" as const, label: t("prompt.compress"), desc: t("prompt.compressDesc") },
                    { key: "creativeWriting" as const, label: t("prompt.creativeWriting"), desc: t("prompt.creativeWritingDesc") },
                    { key: "writerGenerate" as const, label: t("prompt.writerGenerate"), desc: t("prompt.writerGenerateDesc") },
                    { key: "writerExpand" as const, label: t("prompt.writerExpand"), desc: t("prompt.writerExpandDesc") },
                    { key: "writerRewrite" as const, label: t("prompt.writerRewrite"), desc: t("prompt.writerRewriteDesc") },
                    { key: "writerSummarize" as const, label: t("prompt.writerSummarize"), desc: t("prompt.writerSummarizeDesc") }
                  ]).map(({ key, label, desc }) => (
                    <SettingRow key={key} wide label={label} description={desc}>
                      <TextareaField value={settings.promptTemplates?.[key] ?? ""} onChange={(value) => { const tpl: PromptTemplates = { ...settings.promptTemplates, [key]: value }; patch({ promptTemplates: tpl }); }}
                        className="h-24 text-xs leading-relaxed" {...autosaveProps} />
                    </SettingRow>
                  ))}
              </SettingsGroup>

              <SettingsGroup id="settings-prompt-stack" title={t("inspector.promptStack")} description={t("settings.promptStackDesc")}
                actions={<Button onClick={() => void savePromptStack(DEFAULT_PROMPT_STACK)}>{t("settings.promptStackReset")}</Button>}>
                <div className="settings-prompt-stack">
                  {orderedPromptStack.map((block) => (
                    <div key={block.id} draggable
                      onDragStart={() => setDraggedPromptBlockId(block.id)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={() => { if (!draggedPromptBlockId) return; movePromptBlock(draggedPromptBlockId, block.id); setDraggedPromptBlockId(null); }}
                      className={`rounded-lg border p-2 ${PROMPT_STACK_COLORS[block.kind] ?? "border-border bg-bg-primary"}`}>
                      <div className="flex items-center gap-2">
                        <button onClick={() => togglePromptBlock(block.id)} className="rounded-md p-1 text-text-tertiary hover:bg-bg-hover hover:text-text-primary" title={block.enabled ? t("chat.disable") : t("chat.enable")}>
                          {block.enabled
                            ? <svg className="h-3.5 w-3.5 text-success" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                            : <svg className="h-3.5 w-3.5 text-text-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>}
                        </button>
                        <svg className="h-3.5 w-3.5 cursor-grab text-text-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 8h16M4 16h16" /></svg>
                        <span className={`text-xs font-medium capitalize ${block.enabled ? "text-text-primary" : "text-text-tertiary"}`}>{promptBlockLabel(block.kind)}</span>
                      </div>
                      {(block.kind === "system" || block.kind === "jailbreak") && (
                        <TextareaField value={block.content || ""} onChange={(value) => updatePromptBlockContent(block.id, value)}
                          className="mt-2 h-20 rounded-md px-2 py-1.5 text-xs" {...autosaveProps} />
                      )}
                    </div>
                  ))}
                </div>
              </SettingsGroup>

              <SettingsGroup id="settings-default-system-prompts" title={t("settings.defaultSysPrompt")} description={t("settings.baseSysPromptDesc")}>
                <SettingRow wide label={t("settings.defaultSysPrompt")} description={t("settings.defaultSysPromptDesc")}>
                  <TextareaField value={settings.defaultSystemPrompt} onChange={(value) => patch({ defaultSystemPrompt: value })}
                    className="h-40 text-xs leading-relaxed"
                    placeholder={t("settings.defaultSystemPromptPlaceholder")}
                    {...autosaveProps} />
                </SettingRow>
                <SettingRow wide label={t("settings.pureChatSysPrompt")} description={t("settings.pureChatSysPromptDesc")}>
                  <TextareaField value={settings.pureChatSystemPrompt ?? ""} onChange={(value) => patch({ pureChatSystemPrompt: value })}
                    className="h-24 text-xs leading-relaxed"
                    placeholder={t("inspector.systemPromptPurePlaceholder")}
                    {...autosaveProps} />
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {/* ===== TOOLS ===== */}
          {activeCategory === "tools" && (
            <div className="space-y-4">
              <SettingsGroup id="settings-tools-core" title={t("settings.tools")}>
                {toolCallingLocked && <p className="settings-group-note is-warning">{t("settings.toolCallingKoboldDisabled")}</p>}
                <SettingRow toggle label={t("settings.toolCallingEnabled")} description={t("settings.toolCallingDesc")} disabled={toolCallingLocked}>
                  <ToggleSwitch ariaLabel={t("settings.toolCallingEnabled")} checked={settings.toolCallingEnabled ?? false} disabled={toolCallingLocked} onChange={(e) => patch({ toolCallingEnabled: e.target.checked })} />
                </SettingRow>
                <SettingRow label={t("settings.toolCallingPolicy")} description={t("settings.toolCallingPolicyDesc")} disabled={toolCallingLocked}>
                  <SelectField value={settings.toolCallingPolicy ?? "balanced"} onChange={(v) => patch({ toolCallingPolicy: v as AppSettings["toolCallingPolicy"] })} disabled={toolCallingLocked}>
                    <option value="conservative">{t("settings.toolPolicyConservative")}</option>
                    <option value="balanced">{t("settings.toolPolicyBalanced")}</option>
                    <option value="aggressive">{t("settings.toolPolicyAggressive")}</option>
                  </SelectField>
                </SettingRow>
                <SettingRow label={t("settings.maxToolCalls")} disabled={toolCallingLocked}>
                  <InputField type="number" value={String(settings.maxToolCallsPerTurn ?? 4)} disabled={toolCallingLocked}
                    onChange={(v) => { patch({ maxToolCallsPerTurn: clampInteger(v, settings.maxToolCallsPerTurn ?? 4, 1, 12) }); }}
                    {...autosaveProps} />
                </SettingRow>
                <SettingRow toggle label={t("settings.mcpAutoAttachTools")} description={t("settings.mcpAutoAttachToolsDesc")} disabled={toolCallingLocked}>
                  <ToggleSwitch ariaLabel={t("settings.mcpAutoAttachTools")} checked={settings.mcpAutoAttachTools ?? true} disabled={toolCallingLocked} onChange={(e) => patch({ mcpAutoAttachTools: e.target.checked })} />
                </SettingRow>
              </SettingsGroup>

              <ComfyUiSettings settings={settings} onPatch={patch} autosaveProps={autosaveProps} />

              <SettingsGroup id="settings-security" title={t("settings.security")} description={t("settings.securityDesc")}>
                {([
                  { key: "sanitizeMarkdown" as const, label: t("settings.securitySanitizeMarkdown"), desc: t("settings.securitySanitizeMarkdownDesc") },
                  { key: "allowExternalLinks" as const, label: t("settings.securityAllowExternalLinks"), desc: t("settings.securityAllowExternalLinksDesc") },
                  { key: "allowRemoteImages" as const, label: t("settings.securityAllowRemoteImages"), desc: t("settings.securityAllowRemoteImagesDesc") },
                  { key: "allowUnsafeUploads" as const, label: t("settings.securityAllowUnsafeUploads"), desc: t("settings.securityAllowUnsafeUploadsDesc") }
                ]).map((item) => (
                  <SettingRow key={item.key} toggle label={item.label} description={item.desc}>
                    <ToggleSwitch ariaLabel={item.label} checked={settings.security?.[item.key] === true}
                      onChange={(e) => patch({ security: { ...(settings.security || {}), [item.key]: e.target.checked } })} />
                  </SettingRow>
                ))}
              </SettingsGroup>

              <SettingsGroup
                id="settings-plugins"
                title={t("settings.plugins")}
                description={t("settings.pluginsDesc")}
                actions={(
                  <>
                    <input
                      ref={pluginInstallInputRef}
                      type="file"
                      accept=".json,.pluginfile.json,application/json"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        void installPluginfile(file);
                      }}
                    />
                    <Button onClick={() => pluginInstallInputRef.current?.click()} disabled={pluginInstallBusy}>{t("settings.installPluginfile")}</Button>
                    <Button
                      onClick={() => { void refreshPlugins({ force: true }).then(() => showResult(t("settings.pluginsReloaded"), "success")).catch((err) => showResult(String(err), "error")); }}
                      disabled={pluginsLoading}
                    >
                      {t("settings.reloadPlugins")}
                    </Button>
                  </>
                )}
              >
                <SettingRow label={t("settings.pluginsDir")} description={<span className="break-all">{pluginCatalog?.pluginsDir || "—"}</span>}>
                  <Button
                    onClick={() => {
                      const path = pluginCatalog?.pluginsDir || "";
                      if (!path) return;
                      if (!navigator.clipboard?.writeText) {
                        showResult(path, "info");
                        return;
                      }
                      void navigator.clipboard.writeText(path)
                        .then(() => showResult(t("settings.pluginsDirCopied"), "success"))
                        .catch(() => showResult(path, "info"));
                    }}
                    disabled={!pluginCatalog?.pluginsDir}
                  >
                    {t("settings.copyPluginsDir")}
                  </Button>
                </SettingRow>
                <SettingRow label={t("settings.pluginSdk")} description={<span className="break-all">{pluginCatalog?.sdkUrl || "/api/plugins/sdk.js"}</span>}>
                  <span />
                </SettingRow>
                <SettingRow label={t("settings.bundledPluginsDir")} description={<span className="break-all">{pluginCatalog?.bundledPluginsDir || "—"}</span>}>
                  <span />
                </SettingRow>
                <SettingRow toggle label={t("settings.pluginDevAutoRefresh")} description={t("settings.pluginDevAutoRefreshDesc")}>
                  <ToggleSwitch ariaLabel={t("settings.pluginDevAutoRefresh")} checked={pluginDevAutoRefresh} onChange={(e) => {
                    const next = e.target.checked;
                    setPluginDevAutoRefresh(next);
                    setPluginDevAutoRefreshEnabled(next);
                  }} />
                </SettingRow>
                <div className="settings-group-block">
                {pluginsLoading ? (
                  <Notice>{t("settings.loading")}</Notice>
                ) : pluginError ? (
                  <Notice tone="danger">{t("settings.pluginsLoadFailed")}: {pluginError}</Notice>
                ) : plugins.length === 0 ? (
                  <Notice>{t("settings.noPluginsFound")}</Notice>
                ) : (
                  <div className="space-y-2">
                    {plugins.map((plugin) => (
                      <div key={plugin.id} className="settings-item-card">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <div className="truncate text-sm font-semibold text-text-primary">{plugin.name}</div>
                              <span className="ui-badge">v{plugin.version}</span>
                              <span className="ui-badge">{plugin.source === "bundled" ? t("settings.pluginBundled") : t("settings.pluginUser")}</span>
                            </div>
                            <div className="mt-1 text-[11px] text-text-tertiary">{plugin.description || t("settings.pluginsNoDescription")}</div>
                            <div className="mt-2 text-[10px] text-text-tertiary">
                              {t("settings.pluginCapabilities")}: {plugin.tabs.length} {t("settings.pluginTabsCount")} · {plugin.slots.length} {t("settings.pluginSlotsCount")} · {plugin.actions.length} {t("settings.pluginActionsCount")} · {plugin.themes.length} {t("settings.pluginThemesCount")}
                            </div>
                            <div className="mt-2">
                              <div className="text-[10px] uppercase tracking-[0.06em] text-text-tertiary">{t("settings.pluginPermissions")}</div>
                              <div className="mt-1 flex flex-wrap gap-1">
                                {plugin.requestedPermissions.map((permission) => {
                                  const tone = pluginPermissionTone(permission);
                                  const granted = plugin.grantedPermissions.includes(permission);
                                  const className =
                                    tone === "high"
                                      ? granted ? "border-danger-border bg-danger-subtle text-danger" : "border-danger-border/50 bg-transparent text-danger/60"
                                      : tone === "medium"
                                        ? granted ? "border-warning-border bg-warning-subtle text-warning" : "border-warning-border/50 bg-transparent text-warning/60"
                                        : granted ? "border-border-subtle bg-bg-secondary text-text-secondary" : "border-border-subtle bg-transparent text-text-tertiary";
                                  return (
                                    <span key={permission} className={`rounded-full border px-2 py-0.5 text-[10px] ${className}`}>
                                      {permission}{granted ? "" : ` · ${t("settings.pluginPermissionDenied")}`}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                            {hasHighRiskPluginPermissions(plugin.requestedPermissions) && (
                              <div className="mt-2"><Notice tone="danger">{t("settings.pluginHighTrustWarning")}</Notice></div>
                            )}
                            {plugin.actions.length > 0 && (
                              <div className="mt-2">
                                <div className="text-[10px] uppercase tracking-[0.06em] text-text-tertiary">{t("settings.pluginActionLocations")}</div>
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {Array.from(new Set(plugin.actions.map((action) => action.location))).map((location) => (
                                    <span key={location} className="rounded-full border border-accent-border bg-accent-subtle px-2 py-0.5 text-[10px] text-accent">
                                      {location}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <IconButton
                              size="sm"
                              label={t("settings.exportPluginfile")}
                              onClick={() => { void exportPluginfile(plugin); }}
                              icon={(
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0 4-4m-4 4-4-4M5 19h14" />
                                </svg>
                              )}
                            />
                            {plugin.requestedPermissions.length > 0 && (
                              <IconButton
                                size="sm"
                                label={t("settings.pluginPermissionsManage")}
                                data-modal-trigger="plugin-permissions"
                                onClick={() => openPluginPermissions(plugin)}
                                icon={(
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3 5 6v5c0 4.6 2.8 8.2 7 10 4.2-1.8 7-5.4 7-10V6l-7-3Zm-2 9 1.5 1.5L15 10" />
                                  </svg>
                                )}
                              />
                            )}
                            {plugin.settingsFields.length > 0 && (
                              <IconButton
                                size="sm"
                                label={t("settings.pluginSettings")}
                                data-modal-trigger="plugin-settings"
                                onClick={() => { void openPluginSettings(plugin); }}
                                icon={(
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8 4 2-1-2-3-2 .5a8 8 0 0 0-1.6-.9L16 5h-4l-.4 2.6a8 8 0 0 0-1.6.9L8 8 6 11l2 1a8 8 0 0 0 0 2l-2 1 2 3 2-.5a8 8 0 0 0 1.6.9L12 21h4l.4-2.6a8 8 0 0 0 1.6-.9l2 .5 2-3-2-1a8 8 0 0 0 0-2Z" />
                                  </svg>
                                )}
                              />
                            )}
                            <ToggleSwitch checked={plugin.enabled} disabled={Object.prototype.hasOwnProperty.call(pendingPluginStates, plugin.id)} onChange={(e) => {
                              if (e.target.checked && plugin.requestedPermissions.length > 0 && !plugin.permissionsConfigured) {
                                openPluginPermissions(plugin, { enableAfterSave: true });
                                return;
                              }
                              void setPluginEnabled(plugin.id, e.target.checked);
                            }} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                </div>
              </SettingsGroup>

              <SettingsGroup
                id="settings-tools-mcp-functions"
                title={t("settings.mcpFunctions")}
                description={t("settings.mcpFunctionsDesc")}
                actions={(
                  <Button onClick={() => void discoverMcpFunctions()} disabled={mcpDiscoveryLoading || toolCallingLocked}>
                    {mcpDiscoveryLoading ? t("settings.mcpLoadingFunctions") : t("settings.mcpLoadFunctions")}
                  </Button>
                )}
              >
                {discoveredToolsByServer.length === 0 ? (
                  <EmptyState compact title={t("settings.mcpNoFunctions")} />
                ) : discoveredToolsByServer.map((group) => (
                  <div key={group.serverId}>
                    <h4 className="settings-subheading">{group.serverName}</h4>
                    {group.tools.map((tool) => (
                      <SettingRow key={tool.callName} toggle label={tool.toolName} description={tool.callName} disabled={toolCallingLocked}>
                        <ToggleSwitch ariaLabel={tool.toolName} checked={toolStates[tool.callName] !== false} disabled={toolCallingLocked}
                          onChange={(e) => { void setToolEnabled(tool.callName, e.target.checked); }} />
                      </SettingRow>
                    ))}
                  </div>
                ))}
              </SettingsGroup>

              <SettingsGroup
                id="settings-tools-mcp"
                title={t("settings.mcpServers")}
                description={t("settings.mcpServersDesc")}
                actions={(
                  <>
                    <Button onClick={addMcpServer}>{t("settings.mcpAdd")}</Button>
                    <Button variant="primary" onClick={saveMcpServers} disabled={!mcpDirty}>{t("settings.mcpSave")}</Button>
                  </>
                )}
              >
                <SettingRow wide label={t("settings.mcpImportSource")}>
                  <TextareaField value={mcpImportSource} onChange={setMcpImportSource} rows={3} placeholder={t("settings.mcpImportPlaceholder")} />
                  <div className="mt-2">
                    <Button onClick={() => void importMcpServers()} disabled={mcpImportLoading}>
                      {mcpImportLoading ? t("settings.mcpImporting") : t("settings.mcpImport")}
                    </Button>
                  </div>
                </SettingRow>
                <div className="settings-group-block space-y-3">
                  {mcpServersDraft.map((server, index) => {
                    const rowKey = server.id || `mcp-row-${index}`;
                    const testResult = mcpTestResults[rowKey];
                    return (
                      <div key={rowKey} className="settings-item-card">
                        <div className="mb-2 grid grid-cols-2 gap-2">
                          <div><FieldLabel>{t("settings.mcpId")}</FieldLabel><InputField value={server.id} onChange={(v) => updateMcpServer(server.id, { id: v })} /></div>
                          <div><FieldLabel>{t("settings.mcpName")}</FieldLabel><InputField value={server.name} onChange={(v) => updateMcpServer(server.id, { name: v })} /></div>
                        </div>
                        <div className="mb-2 grid grid-cols-2 gap-2">
                          <div><FieldLabel>{t("settings.mcpCommand")}</FieldLabel><InputField value={server.command} onChange={(v) => updateMcpServer(server.id, { command: v })} /></div>
                          <div><FieldLabel>{t("settings.mcpArgs")}</FieldLabel><InputField value={server.args} onChange={(v) => updateMcpServer(server.id, { args: v })} /></div>
                        </div>
                        <div className="mb-2 grid grid-cols-2 gap-2">
                          <div>
                            <FieldLabel>{t("settings.mcpTimeout")}</FieldLabel>
                            <input type="number" min={1000} max={120000} value={server.timeoutMs}
                              onChange={(e) => { const v = Number(e.target.value); updateMcpServer(server.id, { timeoutMs: Number.isFinite(v) ? Math.max(1000, Math.min(120000, Math.floor(v))) : 15000 }); }}
                              className="ui-field w-full px-3 py-2 text-sm" />
                          </div>
                          <div className="flex items-end">
                            <label className="flex w-full items-center justify-between rounded-lg bg-bg-tertiary px-3 py-2">
                              <span className="text-xs font-medium text-text-secondary">{t("settings.mcpEnabled")}</span>
                              <ToggleSwitch checked={server.enabled} onChange={(e) => updateMcpServer(server.id, { enabled: e.target.checked })} />
                            </label>
                          </div>
                        </div>
                        <div><FieldLabel>{t("settings.mcpEnv")}</FieldLabel><TextareaField value={server.env || ""} onChange={(v) => updateMcpServer(server.id, { env: v })} rows={3} /></div>
                        <div className="mt-2 flex gap-2">
                          <Button onClick={() => void testMcpServer(server, rowKey)} disabled={testingMcpId === rowKey}>
                            {testingMcpId === rowKey ? t("settings.mcpTesting") : t("settings.mcpTest")}
                          </Button>
                          <Button variant="danger" onClick={() => removeMcpServer(server.id)}>{t("settings.mcpRemove")}</Button>
                        </div>
                        {testResult && (
                          <div className="mt-2">
                            <Notice tone={testResult.ok ? "success" : "danger"} title={testResult.ok ? t("settings.mcpTestOk") : t("settings.mcpTestFail")}>
                              {testResult.ok
                                ? <>{t("settings.mcpToolsFound")}: {testResult.tools.length}{testResult.tools.length > 0 ? ` · ${testResult.tools.map((tool) => tool.name).join(", ")}` : ""}</>
                                : testResult.error || "Unknown error"}
                            </Notice>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </SettingsGroup>


              <PluginSlotMount slotId="settings.bottom" />
            </div>
          )}

          {activeCategory === "data" && (
            <div className="space-y-4">
              <DataSettings />
              <SettingsGroup id="settings-danger-zone" tone="danger" title={t("settings.dangerZone")} description={t("settings.dangerZoneDesc")}>
                <SettingRow label={t("settings.resetAll")} description={t("settings.resetAllDesc")}>
                  <Button variant="danger" onClick={() => void reset()} disabled={settingsActionBusy}>{t("settings.resetAll")}</Button>
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {activeCategory === "legacy" && (
            <div id="settings-legacy" className="scroll-mt-24">
              <LegacyScreen
                embedded
                initialAgentThreadId={initialLegacyAgentThreadId}
                onInitialAgentThreadHandled={onInitialLegacyAgentThreadHandled}
              />
            </div>
          )}

          {isActive && providerEditor && (
            <ProviderEditorModal
              mode={providerEditor.mode}
              step={providerEditor.step}
              draft={providerDraft}
              busy={settingsActionBusy}
              status={providerResult ? { text: providerResult, variant: resultVariant } : null}
              onStepChange={(step) => { setProviderResult(""); setProviderEditor((current) => current ? { ...current, step } : current); }}
              onClose={() => setProviderEditor(null)}
              onSave={() => { void saveProviderDraft(); }}
              t={t}
            />
          )}

          {isActive && pluginPermissionsPlugin && (
            <ModalShell
              title={pluginPermissionsPlugin.name}
              description={t("settings.pluginPermissionsDesc")}
              closeLabel={t("settings.pluginPermissionsCancel")}
              onClose={() => {
                setPluginPermissionsPlugin(null);
                setPluginPermissionsEnableAfterSave(false);
              }}
              closeDisabled={pluginPermissionsSaving}
              size="md"
              originId="plugin-permissions"
              surfaceClassName="settings-dialog"
              bodyClassName="settings-dialog-body"
              icon={(
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3 5 6v5c0 4.6 2.8 8.2 7 10 4.2-1.8 7-5.4 7-10V6l-7-3Zm-2 9 1.5 1.5L15 10" />
                </svg>
              )}
              footer={(
                <>
                  <span className="vellium-modal-footer-note mr-auto">
                    {pluginPermissionsEnableAfterSave ? t("settings.pluginPermissionsEnableHint") : t("settings.pluginPermissionsRuntimeHint")}
                  </span>
                  <button
                    onClick={() => {
                      setPluginPermissionsPlugin(null);
                      setPluginPermissionsEnableAfterSave(false);
                    }}
                    className="vellium-button vellium-button-secondary"
                  >
                    {t("settings.pluginPermissionsCancel")}
                  </button>
                  <button onClick={() => void savePluginPermissions()} disabled={pluginPermissionsSaving} className="vellium-button vellium-button-primary">
                    {pluginPermissionsSaving ? t("settings.pluginPermissionsSaving") : t("settings.pluginPermissionsSave")}
                  </button>
                </>
              )}
            >
                <div className="settings-dialog-list">
                  {pluginPermissionsPlugin.requestedPermissions.map((permission) => {
                    const tone = pluginPermissionTone(permission);
                    const badgeClass =
                      tone === "high"
                        ? "border-danger-border bg-danger-subtle text-danger"
                        : tone === "medium"
                          ? "border-warning-border bg-warning-subtle text-warning"
                          : "border-border-subtle bg-bg-secondary text-text-secondary";
                    return (
                      <div key={permission} className="rounded-xl border border-border-subtle bg-bg-primary px-3 py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`rounded-full border px-2 py-0.5 text-[10px] ${badgeClass}`}>{permission}</span>
                            </div>
                            <div className="mt-2 text-xs text-text-tertiary">
                              {pluginPermissionDescription(t, permission)}
                            </div>
                          </div>
                          <ToggleSwitch
                            checked={pluginPermissionsDraft[permission] === true}
                            onChange={(e) => setPluginPermissionsDraft((prev) => ({ ...prev, [permission]: e.target.checked }))}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
            </ModalShell>
          )}

          {isActive && pluginSettingsPlugin && (
            <ModalShell
              title={pluginSettingsPlugin.name}
              description={t("settings.pluginSettingsDesc")}
              closeLabel={t("settings.pluginSettingsCancel")}
              onClose={() => setPluginSettingsPlugin(null)}
              closeDisabled={pluginSettingsSaving}
              size="lg"
              originId="plugin-settings"
              surfaceClassName="settings-dialog"
              bodyClassName="settings-dialog-body"
              icon={(
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8 4 2-1-2-3-2 .5a8 8 0 0 0-1.6-.9L16 5h-4l-.4 2.6a8 8 0 0 0-1.6.9L8 8 6 11l2 1a8 8 0 0 0 0 2l-2 1 2 3 2-.5a8 8 0 0 0 1.6.9L12 21h4l.4-2.6a8 8 0 0 0 1.6-.9l2 .5 2-3-2-1a8 8 0 0 0 0-2Z" />
                </svg>
              )}
              footer={(
                <>
                  <button onClick={() => setPluginSettingsPlugin(null)} className="vellium-button vellium-button-secondary">
                    {t("settings.pluginSettingsCancel")}
                  </button>
                  <button
                    onClick={() => void savePluginSettings()}
                    disabled={pluginSettingsLoading || pluginSettingsSaving}
                    className="vellium-button vellium-button-primary"
                  >
                    {pluginSettingsSaving ? t("settings.pluginSettingsSaving") : t("settings.pluginSettingsSave")}
                  </button>
                </>
              )}
            >
                <div className="settings-dialog-fields">
                  {pluginSettingsLoading ? (
                    <div className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-tertiary">{t("settings.pluginSettingsLoading")}</div>
                  ) : (
                    pluginSettingsPlugin.settingsFields.map((field) => {
                      const value = pluginSettingsDraft[field.key];
                      return (
                        <div key={field.id} className="settings-field-group">
                          <FieldLabel>{field.label}</FieldLabel>
                          {field.type === "toggle" ? (
                            <div className="flex items-center justify-between rounded-lg border border-border-subtle bg-bg-primary px-3 py-2.5">
                              <div className="min-w-0 text-xs text-text-secondary">{field.description || field.placeholder || ""}</div>
                              <ToggleSwitch
                                checked={value === true}
                                onChange={(e) => setPluginSettingsDraft((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                              />
                            </div>
                          ) : field.type === "select" ? (
                            <SelectField value={String(value ?? "")} onChange={(next) => setPluginSettingsDraft((prev) => ({ ...prev, [field.key]: next }))}>
                              <option value="">{field.placeholder || "—"}</option>
                              {(field.options || []).map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </SelectField>
                          ) : field.type === "textarea" ? (
                            <textarea
                              value={String(value ?? "")}
                              onChange={(e) => setPluginSettingsDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                              rows={field.rows || 4}
                              placeholder={field.placeholder}
                              className="w-full rounded-lg border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary"
                            />
                          ) : field.type === "number" || field.type === "range" ? (
                            <div className="space-y-2">
                              <input
                                type={field.type}
                                min={field.min}
                                max={field.max}
                                step={field.step}
                                value={Number(value ?? field.defaultValue ?? 0)}
                                onChange={(e) => setPluginSettingsDraft((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))}
                                className="w-full rounded-lg border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary"
                              />
                              {field.type === "range" && (
                                <div className="text-xs text-text-tertiary">{Number(value ?? field.defaultValue ?? 0)}</div>
                              )}
                            </div>
                          ) : (
                            <InputField
                              type={field.type === "secret" ? "password" : "text"}
                              value={String(value ?? "")}
                              onChange={(next) => setPluginSettingsDraft((prev) => ({ ...prev, [field.key]: next }))}
                              placeholder={field.placeholder}
                            />
                          )}
                          {field.description && field.type !== "toggle" && (
                            <div className="mt-1 text-[11px] text-text-tertiary">{field.description}</div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
            </ModalShell>
          )}

          {isActive && managedBackendLogsFor && (
            <ModalShell
              title={managedBackendLogsFor.name}
              description={t("settings.backendLogsDesc")}
              closeLabel={t("common.close")}
              onClose={() => setManagedBackendLogsFor(null)}
              size="xl"
              originId="backend-logs"
              surfaceClassName="settings-dialog backend-logs-dialog"
              bodyClassName="settings-dialog-body"
              icon={(
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="m6 8 4 4-4 4m6 0h6M4 4h16v16H4z" />
                </svg>
              )}
              footer={(
                <button onClick={() => setManagedBackendLogsFor(null)} className="vellium-button vellium-button-primary">
                  {t("common.close")}
                </button>
              )}
            >
                <div className="backend-log-stack">
                  <div className="backend-log-command">
                    {managedBackendStateMap.get(managedBackendLogsFor.id)?.commandPreview || buildManagedBackendCommand(managedBackendLogsFor).command}
                  </div>
                  <div className="backend-log-output">
                    {managedBackendLogs.length === 0 ? (
                      <div className="text-slate-400">{t("settings.backendLogsEmpty")}</div>
                    ) : managedBackendLogs.map((entry) => (
                      <div key={entry.id} className="mb-1 whitespace-pre-wrap wrap-break-word">
                        <span className={entry.stream === "stderr" ? "text-rose-300" : entry.stream === "system" ? "text-amber-300" : "text-slate-200"}>
                          [{entry.stream}] {entry.text}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
            </ModalShell>
          )}

        </div>
      </div>
    </div>
  );
}
