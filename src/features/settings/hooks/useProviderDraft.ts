import { useMemo, useState } from "react";
import { api } from "../../../shared/api";
import type { TranslationKey } from "../../../shared/i18n";
import { PROVIDER_PRESETS, type ProviderPreset } from "../../../shared/providerPresets";
import type { ProviderModel, ProviderProfile } from "../../../shared/types/contracts";
import { useLlamaCppEndpointEditor } from "./useLlamaCppEndpointEditor";
import { isLocalProviderEndpoint, parseManualModels, resolveProviderPresetKey } from "../providerUtils";

export type ProviderType = "openai" | "koboldcpp" | "custom";
type ShowResult = (message: string, variant?: "info" | "success" | "error") => void;

/**
 * Draft of the provider being added or edited in the provider dialog. Owns the form fields,
 * preset application, connection test and save; the screen only decides when the dialog opens.
 */
export function useProviderDraft({ providers, t, showResult, runAction, onSaved, onPresetApplied }: {
  providers: ProviderProfile[];
  t: (key: TranslationKey) => string;
  showResult: ShowResult;
  runAction: (action: () => Promise<void>) => Promise<void>;
  onSaved: (saved: ProviderProfile, providers: ProviderProfile[]) => void;
  onPresetApplied?: (preset: ProviderPreset) => void;
}) {
  const [presetKey, setPresetKey] = useState(PROVIDER_PRESETS[0].key);
  const preset = useMemo(() => PROVIDER_PRESETS.find((item) => item.key === presetKey) ?? PROVIDER_PRESETS[0], [presetKey]);
  const [id, setId] = useState(preset.defaultId);
  const [name, setName] = useState(preset.defaultName);
  const [baseUrl, setBaseUrl] = useState(preset.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [localOnly, setLocalOnly] = useState(preset.localOnly);
  const [type, setType] = useState<ProviderType>(preset.providerType);
  const [adapterId, setAdapterId] = useState("");
  const [manualModelsText, setManualModelsText] = useState("");
  const [models, setModels] = useState<ProviderModel[] | null>(null);
  const [testing, setTesting] = useState(false);

  const editingProvider = useMemo(() => providers.find((provider) => provider.id === id) ?? null, [providers, id]);
  const manualModels = useMemo(() => parseManualModels(manualModelsText), [manualModelsText]);
  const llamaCpp = useLlamaCppEndpointEditor({ baseUrl, apiKey, fullLocalOnly: localOnly, editingProvider, t, showResult });
  const showExternalWarning = localOnly && Boolean(baseUrl.trim()) && !isLocalProviderEndpoint(baseUrl.trim());
  const canTest = Boolean(baseUrl.trim());

  function applyPreset(next: ProviderPreset) {
    setPresetKey(next.key);
    setId(next.defaultId);
    setName(next.defaultName);
    setBaseUrl(next.baseUrl);
    setApiKey("");
    setProxyUrl("");
    setLocalOnly(next.localOnly);
    setType(next.providerType);
    setAdapterId("");
    setManualModelsText("");
    setModels(null);
    llamaCpp.reset();
    onPresetApplied?.(next);
  }

  function loadProfile(profile: ProviderProfile) {
    setPresetKey(resolveProviderPresetKey(profile));
    setId(profile.id);
    setName(profile.name);
    setBaseUrl(profile.baseUrl);
    setApiKey("");
    setProxyUrl(profile.proxyUrl || "");
    setLocalOnly(Boolean(profile.fullLocalOnly));
    setType(profile.providerType === "koboldcpp" || profile.providerType === "custom" ? profile.providerType : "openai");
    setAdapterId(profile.adapterId || "");
    setManualModelsText(Array.isArray(profile.manualModels) ? profile.manualModels.join("\n") : "");
    setModels(null);
    llamaCpp.loadProfile(profile);
  }

  function previewPayload() {
    return {
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim() || "local-key",
      fullLocalOnly: localOnly,
      providerType: type,
      adapterId: type === "custom" ? adapterId.trim() || null : null,
      manualModels
    };
  }

  /** Checks the connection and lists the models the endpoint offers, without saving. */
  async function test() {
    if (!canTest) {
      showResult(t("settings.fillProviderRequired"), "error");
      return;
    }
    setTesting(true);
    try {
      const result = await api.providerPreviewTest(previewPayload());
      if (!result.ok) {
        setModels(null);
        showResult(result.error || t("settings.providerBlockedOrInvalid"), "error");
        return;
      }
      const list = await api.providerPreviewModels(previewPayload()).catch(() => [] as ProviderModel[]);
      setModels(list);
      const llamaStatus = type === "openai" ? await llamaCpp.refresh(false).catch(() => null) : null;
      const base = list.length ? `${t("settings.connectionCheckOk")} · ${t("settings.modelsLoaded")}: ${list.length}` : t("settings.connectionCheckOk");
      showResult(llamaStatus?.detected ? `${base} · llama.cpp: ${t(`settings.llamaApiState.${llamaStatus.state}` as TranslationKey)}` : base, "success");
    } catch (error) {
      setModels(null);
      showResult(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setTesting(false);
    }
  }

  function profileFields() {
    return {
      id: id.trim(),
      name: name.trim(),
      proxyUrl: proxyUrl.trim() || null,
      fullLocalOnly: localOnly,
      providerType: type,
      adapterId: type === "custom" ? adapterId.trim() || null : null,
      manualModels,
      llamaCppManagementEnabled: type === "openai" && llamaCpp.enabled
    };
  }

  async function finishSave(profile: ProviderProfile) {
    onSaved(profile, await api.providerList());
    showResult(`${t("settings.providerSaved")}: ${profile.name}`, "success");
  }

  /** Saves the draft; resolves true when the provider was stored. */
  async function save(): Promise<boolean> {
    if (!id.trim() || !name.trim() || !baseUrl.trim()) {
      showResult(t("settings.fillProviderRequired"), "error");
      return false;
    }
    if (type === "custom" && !adapterId.trim()) {
      showResult(t("settings.fillAdapterRequired"), "error");
      return false;
    }
    let saved = false;
    await runAction(async () => {
      await finishSave(await api.providerUpsert({ ...profileFields(), baseUrl: baseUrl.trim(), apiKey: apiKey.trim() || "local-key" }));
      saved = true;
    });
    return saved;
  }

  /** Fills in the address and key from Trace Engine and saves the provider. */
  async function connectTraceEngine(options: { signal: AbortSignal; onCode: (userCode: string) => void }) {
    if (!id.trim() || !name.trim()) throw new Error(t("settings.fillProviderRequired"));
    await finishSave(await api.providerConnectTraceEngine(profileFields(), options));
  }

  return {
    preset, id, setId, name, setName, baseUrl, setBaseUrl, apiKey, setApiKey, proxyUrl, setProxyUrl,
    localOnly, setLocalOnly, type, setType, adapterId, setAdapterId, manualModelsText, setManualModelsText,
    manualModels, models, testing, editingProvider, llamaCpp, showExternalWarning, canTest,
    applyPreset, loadProfile, test, save, connectTraceEngine
  };
}

export type ProviderDraft = ReturnType<typeof useProviderDraft>;
