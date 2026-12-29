import { ModalShell } from "../../../components/ModalShell";
import { Button } from "../../../components/Button";
import { Notice } from "../../../components/Panels";
import type { TranslationKey } from "../../../shared/i18n";
import { PROVIDER_PRESETS } from "../../../shared/providerPresets";
import type { ProviderDraft, ProviderType } from "../hooks/useProviderDraft";
import { FieldLabel, InputField, SelectField, TextareaField, ToggleSwitch } from "./FormControls";
import { LlamaCppEndpointSettings } from "./LlamaCppEndpointSettings";
import { TraceEngineConnect } from "./TraceEngineConnect";

export type ProviderEditorStep = "presets" | "form";

/**
 * Add/edit dialog for one provider. Adding starts with the preset gallery; picking a preset
 * pre-fills the form. Editing opens the form directly.
 */
export function ProviderEditorModal({ mode, step, draft, busy, status, onStepChange, onClose, onSave, onConnected, t }: {
  mode: "add" | "edit";
  step: ProviderEditorStep;
  draft: ProviderDraft;
  busy: boolean;
  status: { text: string; variant: "info" | "success" | "error" } | null;
  onStepChange: (step: ProviderEditorStep) => void;
  onClose: () => void;
  onSave: () => void;
  onConnected: () => void;
  t: (key: TranslationKey) => string;
}) {
  const showPresets = mode === "add" && step === "presets";
  const isCustom = draft.type === "custom";
  const canManageLlamaModels = Boolean(
    draft.editingProvider
    && draft.editingProvider.baseUrl.trim().replace(/\/+$/, "") === draft.baseUrl.trim().replace(/\/+$/, "")
    && draft.editingProvider.llamaCppManagementEnabled
  );

  return (
    <ModalShell
      title={mode === "edit" ? t("settings.editProvider") : t("settings.addProvider")}
      description={showPresets ? t("settings.choosePresetDesc") : t("settings.providerEditorDesc")}
      closeLabel={t("chat.cancel")}
      onClose={onClose}
      closeDisabled={busy}
      size="lg"
      surfaceClassName="settings-dialog"
      bodyClassName="settings-dialog-body"
      footer={showPresets ? undefined : (
        <>
          {mode === "add" ? (
            <Button variant="ghost" className="mr-auto" onClick={() => onStepChange("presets")} disabled={busy}>
              ← {t("settings.choosePreset")}
            </Button>
          ) : <span className="mr-auto" />}
          <Button onClick={() => { void draft.test(); }} disabled={!draft.canTest || draft.testing || busy}>
            {draft.testing ? t("settings.testing") : t("settings.test")}
          </Button>
          <Button variant="primary" onClick={onSave} disabled={busy}>{t("settings.saveProvider")}</Button>
        </>
      )}
    >
      {showPresets ? (
        <div className="settings-preset-grid">
          {PROVIDER_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="settings-preset-card"
              onClick={() => { draft.applyPreset(preset); onStepChange("form"); }}
            >
              <span className="settings-preset-card-head">
                <span className="settings-preset-card-title">{preset.label}</span>
                {preset.localOnly ? <span className="ui-badge">{t("settings.localEndpoints")}</span> : null}
              </span>
              <span className="settings-preset-card-desc">{preset.description}</span>
              <span className="settings-preset-card-url">{preset.baseUrl}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="settings-provider-form">
          {status ? <Notice tone={status.variant === "error" ? "danger" : status.variant === "success" ? "success" : "info"}>{status.text}</Notice> : null}
          {draft.preset.key === "trace_engine" ? (
            <TraceEngineConnect connect={draft.connectTraceEngine} onConnected={onConnected} disabled={busy} t={t} />
          ) : null}
          <div className="settings-provider-form-grid">
            <div>
              <FieldLabel>{t("settings.providerName")}</FieldLabel>
              <InputField value={draft.name} onChange={draft.setName} placeholder={t("settings.providerNamePlaceholder")} />
            </div>
            <div>
              <FieldLabel>{t("settings.providerId")}</FieldLabel>
              <InputField value={draft.id} onChange={draft.setId} placeholder={t("settings.providerIdPlaceholder")} disabled={mode === "edit"} />
            </div>
            <div className="is-wide">
              <FieldLabel>{t("settings.baseUrl")}</FieldLabel>
              <InputField value={draft.baseUrl} onChange={draft.setBaseUrl} placeholder={t("settings.baseUrlPlaceholder")} />
            </div>
            <div>
              <FieldLabel>{t("settings.providerType")}</FieldLabel>
              <SelectField value={draft.type} onChange={(value) => draft.setType(value as ProviderType)}>
                <option value="openai">{t("settings.providerTypeOpenAi")}</option>
                <option value="koboldcpp">{t("settings.providerTypeKobold")}</option>
                <option value="custom">{t("settings.providerTypeCustom")}</option>
              </SelectField>
            </div>
            <div>
              <FieldLabel>{t("settings.apiKey")}</FieldLabel>
              <InputField
                type="password"
                value={draft.apiKey}
                onChange={draft.setApiKey}
                placeholder={draft.editingProvider?.apiKeyMasked || draft.preset.apiKeyHint}
              />
            </div>
            {isCustom ? (
              <div className="is-wide">
                <FieldLabel>{t("settings.adapterId")}</FieldLabel>
                <InputField value={draft.adapterId} onChange={draft.setAdapterId} placeholder={t("settings.adapterIdPlaceholder")} />
              </div>
            ) : null}
          </div>

          {draft.models ? (
            <div className="settings-provider-models">
              <div className="settings-provider-models-title">{t("settings.modelsLoaded")}: {draft.models.length}</div>
              {draft.models.length ? (
                <div className="settings-provider-models-list">
                  {draft.models.slice(0, 24).map((model) => <span key={model.id} className="ui-badge">{model.label || model.id}</span>)}
                  {draft.models.length > 24 ? <span className="ui-badge">+{draft.models.length - 24}</span> : null}
                </div>
              ) : <div className="settings-group-note">{t("settings.noModelsReturned")}</div>}
            </div>
          ) : null}

          <details className="settings-provider-advanced">
            <summary>{t("settings.providerAdvancedOptions")}</summary>
            <div className="settings-provider-advanced-body">
              <div>
                <FieldLabel>{t("settings.proxyUrl")}</FieldLabel>
                <InputField value={draft.proxyUrl} onChange={draft.setProxyUrl} placeholder={t("settings.proxyUrlPlaceholder")} />
              </div>
              <div>
                <div className="flex items-center justify-between gap-3">
                  <FieldLabel>{t("settings.providerManualFallback")}</FieldLabel>
                  <span className="text-[11px] text-text-tertiary">{draft.manualModels.length}</span>
                </div>
                <TextareaField value={draft.manualModelsText} onChange={draft.setManualModelsText} rows={3} placeholder={"gpt-4.1\nmy-local-model"} />
                <div className="mt-1 text-[11px] text-text-tertiary">{t("settings.providerManualFallbackDesc")}</div>
              </div>
              <label className="setting-row is-toggle">
                <span className="setting-row-copy">
                  <span className="setting-row-label"><span>{t("settings.localOnly")}</span></span>
                  <span className="setting-row-desc block">{t("settings.fullLocalDesc")}</span>
                </span>
                <span className="setting-row-control">
                  <ToggleSwitch ariaLabel={t("settings.localOnly")} checked={draft.localOnly} onChange={(event) => draft.setLocalOnly(event.target.checked)} />
                </span>
              </label>
              {draft.showExternalWarning ? <Notice tone="danger">{t("settings.localOnlyExternalWarning")}</Notice> : null}
              {draft.type === "openai" ? (
                <LlamaCppEndpointSettings
                  enabled={draft.llamaCpp.enabled}
                  busy={draft.llamaCpp.busy}
                  status={draft.llamaCpp.status}
                  canManageModels={canManageLlamaModels}
                  onEnabledChange={draft.llamaCpp.setEnabled}
                  onRefresh={async () => { await draft.llamaCpp.refresh(); }}
                  onLoadModel={(model) => draft.llamaCpp.changeModel(model, true)}
                  onUnloadModel={(model) => draft.llamaCpp.changeModel(model, false)}
                  t={t}
                />
              ) : null}
            </div>
          </details>
        </div>
      )}
    </ModalShell>
  );
}
