import { Button } from "../../../components/Button";
import { Notice } from "../../../components/Panels";
import type { TranslationKey } from "../../../shared/i18n";
import type { AppSettings, ProviderModel, ProviderProfile } from "../../../shared/types/contracts";
import { isLocalProviderEndpoint } from "../providerUtils";
import { SelectField, ToggleSwitch } from "./FormControls";
import { SettingRow, SettingsGroup } from "./SettingRow";

interface ProviderSettingsProps {
  settings: AppSettings;
  providers: ProviderProfile[];
  selectedProviderId: string;
  selectedModelId: string;
  models: ProviderModel[];
  translateModels: ProviderModel[];
  compressModels: ProviderModel[];
  busy: boolean;
  onSelectProvider: (providerId: string) => void;
  onApplyModel: (modelId: string) => void;
  onLoadModels: () => void;
  onLoadTranslateModels: () => void;
  onAddProvider: () => void;
  onEditProvider: (provider: ProviderProfile) => void;
  onPatch: (patch: Partial<AppSettings>) => void;
  t: (key: TranslationKey) => string;
}

function providerTypeLabel(type: ProviderProfile["providerType"] | undefined, t: (key: TranslationKey) => string) {
  if (type === "koboldcpp") return t("settings.providerTypeKobold");
  if (type === "custom") return t("settings.providerTypeCustom");
  return t("settings.providerTypeOpenAi");
}

/** "AI & Models": the model chat uses, saved providers, connection mode and helper models. */
export function ProviderSettings({
  settings, providers, selectedProviderId, selectedModelId, models, translateModels, compressModels, busy,
  onSelectProvider, onApplyModel, onLoadModels, onLoadTranslateModels, onAddProvider, onEditProvider, onPatch, t
}: ProviderSettingsProps) {
  const activeProvider = providers.find((provider) => provider.id === settings.activeProviderId) ?? null;
  const pendingProvider = Boolean(selectedProviderId) && selectedProviderId !== settings.activeProviderId;

  return (
    <div className="space-y-4">
      <SettingsGroup
        id="settings-active-model"
        title={t("settings.activeModel")}
        description={t("settings.activeModelDesc")}
        actions={settings.activeModel ? (
          <span className="ui-badge is-success">{`${activeProvider?.name || settings.activeProviderId} · ${settings.activeModel}`}</span>
        ) : providers.length ? <span className="ui-badge is-warning">{t("settings.noActiveModel")}</span> : null}
      >
        {providers.length === 0 ? (
          <div className="settings-group-block">
            <Notice tone="warning" title={t("settings.noProvidersTitle")} action={<Button variant="primary" onClick={onAddProvider}>{t("settings.addProvider")}</Button>}>
              {t("settings.noProvidersDesc")}
            </Notice>
          </div>
        ) : (
          <>
            <SettingRow label={t("settings.provider")} description={pendingProvider ? t("settings.providerNotActiveHint") : undefined}>
              <SelectField value={selectedProviderId} onChange={onSelectProvider} disabled={busy}>
                <option value="">{t("settings.selectProvider")}</option>
                {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
              </SelectField>
            </SettingRow>
            <SettingRow
              label={t("chat.model")}
              description={models.length ? `${t("settings.modelsLoaded")}: ${models.length}` : t("settings.noModelsReturned")}
              aside={<button type="button" className="setting-inline-button" onClick={onLoadModels} disabled={!selectedProviderId}>{t("settings.loadModels")}</button>}
            >
              <SelectField value={selectedModelId} onChange={onApplyModel} disabled={!selectedProviderId || busy}>
                <option value="">{t("settings.selectModel")}</option>
                {models.map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
              </SelectField>
            </SettingRow>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup
        id="settings-providers"
        title={t("settings.providerLibrary")}
        description={t("settings.providerLibraryDesc")}
        actions={providers.length ? <Button variant="primary" onClick={onAddProvider} disabled={busy}>+ {t("settings.addProvider")}</Button> : null}
      >
        {providers.length === 0 ? (
          <p className="settings-group-note">{t("settings.noProvidersTitle")}</p>
        ) : providers.map((provider) => {
          const local = provider.fullLocalOnly || isLocalProviderEndpoint(provider.baseUrl);
          const isActive = provider.id === settings.activeProviderId;
          return (
            <div key={provider.id} className="setting-row settings-provider-row">
              <div className="setting-row-copy">
                <div className="setting-row-label">
                  <span className="truncate">{provider.name}</span>
                  {isActive ? <span className="ui-badge is-accent">{t("settings.activeModelSet")}</span> : null}
                </div>
                <div className="setting-row-desc settings-provider-row-meta">
                  <span>{providerTypeLabel(provider.providerType, t)}</span>
                  <span>{local ? t("settings.localEndpoints") : t("settings.remoteEndpoints")}</span>
                  <span className="truncate">{provider.baseUrl}</span>
                </div>
              </div>
              <div className="setting-row-control">
                {!isActive ? (
                  <Button variant="ghost" onClick={() => onSelectProvider(provider.id)} disabled={busy}>{t("settings.useProvider")}</Button>
                ) : null}
                <Button onClick={() => onEditProvider(provider)} disabled={busy}>{t("chat.edit")}</Button>
              </div>
            </div>
          );
        })}
      </SettingsGroup>

      <SettingsGroup id="settings-runtime-mode" title={t("settings.runtimeMode")} description={t("settings.runtimeModeDesc")}>
        <SettingRow
          toggle
          label={t("settings.fullLocalMode")}
          description={settings.fullLocalMode ? t("settings.activeRoutingLocalMode") : t("settings.activeRoutingRemoteMode")}
        >
          <ToggleSwitch ariaLabel={t("settings.fullLocalMode")} checked={settings.fullLocalMode === true} onChange={(event) => onPatch({ fullLocalMode: event.target.checked })} />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup id="settings-helper-models" title={t("settings.helperModels")} description={t("settings.helperModelsDesc")}>
        <SettingRow label={t("settings.translateModel")} description={t("settings.translateModelDesc")}>
          <SelectField value={settings.translateProviderId || ""} onChange={(value) => onPatch({ translateProviderId: value || null, translateModel: null })}>
            <option value="">({t("settings.activeModel")})</option>
            {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </SelectField>
        </SettingRow>
        {settings.translateProviderId ? (
          <SettingRow
            label={`${t("settings.translateModel")} · ${t("chat.model")}`}
            aside={<button type="button" className="setting-inline-button" onClick={onLoadTranslateModels}>{t("settings.loadModels")}</button>}
          >
            <SelectField value={settings.translateModel || ""} onChange={(value) => onPatch({ translateModel: value || null })}>
              <option value="">({t("settings.activeModel")})</option>
              {translateModels.map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
            </SelectField>
          </SettingRow>
        ) : null}
        <SettingRow label={t("settings.compressModel")} description={t("settings.compressModelDesc")}>
          <SelectField value={settings.compressProviderId || ""} onChange={(value) => onPatch({ compressProviderId: value || null })}>
            <option value="">({t("settings.activeModel")})</option>
            {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </SelectField>
        </SettingRow>
        {settings.compressProviderId ? (
          <SettingRow label={`${t("settings.compressModel")} · ${t("chat.model")}`}>
            <SelectField value={settings.compressModel || ""} onChange={(value) => onPatch({ compressModel: value || null })}>
              <option value="">({t("settings.activeModel")})</option>
              {compressModels.map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
            </SelectField>
          </SettingRow>
        ) : null}
      </SettingsGroup>
    </div>
  );
}
