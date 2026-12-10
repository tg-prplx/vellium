import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/Button";
import { api } from "../../../shared/api";
import { DEFAULT_CHARACTER_ENGINE_SETTINGS, normalizeCharacterEngineSettings } from "../../../shared/characterEngineSettings";
import { useI18n, type TranslationKey } from "../../../shared/i18n";
import type { AppSettings, ProviderModel, ProviderProfile } from "../../../shared/types/contracts";
import { CE_SUBSYSTEMS, type CharacterEngineSettings as EngineSettings, type CeMode } from "../../../shared/types/characterEngine";
import { InputField, SelectField, ToggleSwitch } from "./FormControls";
import { SettingRow, SettingsGroup } from "./SettingRow";

const CE_NUMERIC_FIELDS = [
  ["analysisEveryTurns", 0, 20, 1], ["reflectionEveryMessages", 0, 500, 1],
  ["emotionSensitivity", 0.25, 2, 0.05], ["recencyHalfLifeMessages", 10, 100000, 1],
  ["forgettingRate", 0, 1, 0.05], ["minMemoryImportance", 0, 0.95, 0.05],
  ["memoryCapacity", 40, 20000, 1], ["contextTokenBudget", 120, 4000, 1],
  ["retrievalTopK", 1, 20, 1], ["messagesPerStoryHour", 0, 60, 0.5],
  ["preAnalysisTimeoutMs", 1000, 60000, 100],
  ["analysisMaxTokens", 256, 8000, 1], ["analysisTemperature", 0, 1.5, 0.05],
  ["consolidationMinAgeMessages", 0, 100000, 1], ["developmentRate", 0, 2, 0.05], ["maxTraitDrift", 0, 0.5, 0.01]
] as const;

export function CharacterEngineSettings({ settings, providers, onPatch }: {
  settings: AppSettings;
  providers: ProviderProfile[];
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
}) {
  const { t } = useI18n();
  const engine = normalizeCharacterEngineSettings(settings.characterEngine);
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    ++request.current;
    setModels([]);
    setLoading(false);
    setError("");
    return () => { ++request.current; };
  }, [settings.characterStateProviderId]);
  async function save(next: Partial<AppSettings>) {
    if (saving) return;
    setSaving(true);
    try { await onPatch(next); } finally { setSaving(false); }
  }
  function patch(next: Partial<EngineSettings>) {
    void save({ characterEngine: normalizeCharacterEngineSettings(next, engine) });
  }
  async function loadModels() {
    if (!settings.characterStateProviderId) return;
    const token = ++request.current;
    setLoading(true);
    setError("");
    try {
      const next = await api.providerFetchModels(settings.characterStateProviderId);
      if (token === request.current) setModels(next);
    } catch (err) {
      if (token === request.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }
  return <fieldset disabled={saving} className="space-y-4 disabled:opacity-70">
    <SettingsGroup id="settings-character-engine" title={t("ce.title")} description={t("ce.globalHint")}>
      <SettingRow label={t("ce.globalEnabled")} description={t("ce.masterHint")}><ToggleSwitch checked={engine.enabled} onChange={(event) => patch({ enabled: event.target.checked })} /></SettingRow>
      <SettingRow label={t("ce.enableForNewChats")}><ToggleSwitch checked={engine.enableForNewChats} onChange={(event) => patch({ enableForNewChats: event.target.checked })} /></SettingRow>
      <SettingRow label={t("ce.runInLightRp")} description={t("ce.runInLightRpHint")}><ToggleSwitch checked={engine.runInLightRp} onChange={(event) => patch({ runInLightRp: event.target.checked })} /></SettingRow>
      <SettingRow label={t("ce.mode")} description={t("ce.modeHint")}><SelectField value={engine.mode} onChange={(mode) => patch({ mode: mode as CeMode })}>
        {(["lightweight", "balanced", "advanced"] as const).map((mode) => <option key={mode} value={mode}>{t(`ce.mode.${mode}` as TranslationKey)}</option>)}
      </SelectField></SettingRow>
      <SettingRow label={t("ce.consolidation")} description={t("ce.consolidationHint")}><span className="text-xs text-text-secondary">{t(engine.mode === "lightweight" ? "ce.consolidationDeterministic" : "ce.consolidationModel")}</span></SettingRow>
      <SettingRow label={t("ce.consolidationEnabled")}><ToggleSwitch checked={engine.consolidationEnabled} onChange={(event) => patch({ consolidationEnabled: event.target.checked })} /></SettingRow>
      {CE_SUBSYSTEMS.map((key) => <SettingRow key={key} label={t(`ce.subsystem.${key}` as TranslationKey)} description={key === "development" ? t("ce.developmentHint") : undefined}>
        <ToggleSwitch checked={engine.subsystems[key]} onChange={(event) => patch({ subsystems: { ...engine.subsystems, [key]: event.target.checked } })} />
      </SettingRow>)}
      <div className="flex justify-end"><Button variant="secondary" onClick={() => { void save({ characterEngine: normalizeCharacterEngineSettings(DEFAULT_CHARACTER_ENGINE_SETTINGS), characterStateProviderId: null, characterStateModel: null }); }}>{t("ce.resetDefaults")}</Button></div>
    </SettingsGroup>
    <SettingsGroup id="settings-character-model" title={t("ce.model")} description={t("ce.modelHint")}>
      <SettingRow label={t("settings.provider")}><SelectField value={settings.characterStateProviderId || ""} onChange={(value) => { void save({ characterStateProviderId: value || null, characterStateModel: null }); }}>
        <option value="">{t("ce.modelFallback")}</option>
        {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
      </SelectField></SettingRow>
      <SettingRow label={t("ce.model")}><div className="flex flex-wrap gap-2">
        <InputField value={settings.characterStateModel || ""} disabled={!settings.characterStateProviderId} placeholder={t("ce.modelId")} list="ce-models" commitMode="blur" onChange={(value) => { void save({ characterStateModel: value.trim() || null }); }} />
        <datalist id="ce-models">{models.map((model) => <option key={model.id} value={model.id} />)}</datalist>
        <Button variant="secondary" disabled={loading || !settings.characterStateProviderId} onClick={() => { void loadModels(); }}>{t(loading ? "ce.loading" : "settings.loadModels")}</Button>
      </div></SettingRow>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </SettingsGroup>
    <SettingsGroup id="settings-character-tuning" title={t("ce.tuning")} description={t("ce.cadenceHint")}>
      {CE_NUMERIC_FIELDS.map(([key, min, max, step]) => <SettingRow key={key} label={t(`ce.setting.${key}` as TranslationKey)}>
        <InputField type="number" value={String(engine[key])} min={min} max={max} step={step} commitMode="blur" onChange={(raw) => { if (raw.trim() && Number.isFinite(Number(raw))) patch({ [key]: Number(raw) }); }} />
      </SettingRow>)}
      <SettingRow label={t("ce.setting.realTimeDecay")} description={t("ce.realTimeHint")}><ToggleSwitch checked={engine.realTimeDecay} onChange={(event) => patch({ realTimeDecay: event.target.checked })} /></SettingRow>
    </SettingsGroup>
    <SettingsGroup id="settings-character-retrieval" title={t("ce.weights")} description={t("ce.weightsHint")}>
      {(Object.keys(engine.weights) as Array<keyof EngineSettings["weights"]>).map((key) => <SettingRow key={key} label={t(`ce.weight.${key}` as TranslationKey)}>
        <InputField type="number" value={String(engine.weights[key])} min={0} max={2} step={0.05} commitMode="blur" onChange={(raw) => { if (raw.trim() && Number.isFinite(Number(raw))) patch({ weights: { ...engine.weights, [key]: Number(raw) } }); }} />
      </SettingRow>)}
    </SettingsGroup>
  </fieldset>;
}
