import { useRef, useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import type { AppSettings } from "../../../shared/types/contracts";
import { DEFAULT_COMFY_CHAT_TOOL_DESCRIPTION, isComfyApiWorkflow, MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS, MAX_COMFY_WORKFLOWS, MAX_COMFY_WORKFLOW_CHARS, type ComfyWorkflowPreset } from "../../../shared/types/comfy";
import { InputField, TextareaField, ToggleSwitch } from "./FormControls";
import { SettingRow, SettingsGroup } from "./SettingRow";

interface ComfyUiSettingsProps {
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
  autosaveProps: { commitMode: "debounced"; debounceMs: number };
}

/** One ComfyUI server and a list of API workflows, shared by novels and the chat image tool. */
export function ComfyUiSettings({ settings, onPatch, autosaveProps }: ComfyUiSettingsProps) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const [status, setStatus] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState("");
  const workflows = settings.comfyWorkflows ?? [];
  const defaultId = workflows.some((item) => item.id === settings.comfyDefaultWorkflowId) ? settings.comfyDefaultWorkflowId : workflows[0]?.id;

  const update = (id: string, patch: Partial<ComfyWorkflowPreset>) =>
    onPatch({ comfyWorkflows: workflows.map((item) => item.id === id ? { ...item, ...patch } : item) });

  async function importFile(file: File | undefined) {
    const target = replaceId.current; replaceId.current = null;
    if (!file) return;
    try {
      if (file.size > MAX_COMFY_WORKFLOW_CHARS) throw new Error(t("novel.workflowTooLarge"));
      const workflow: unknown = JSON.parse(await file.text());
      if (!isComfyApiWorkflow(workflow)) throw new Error(t("novel.setup.workflowInvalid"));
      if (target) { await update(target, { workflow }); setStatus({ id: target, ok: true, text: t("novel.setup.workflowLoaded") }); return; }
      if (workflows.length >= MAX_COMFY_WORKFLOWS) throw new Error(t("settings.comfyTooMany").replace("{count}", String(MAX_COMFY_WORKFLOWS)));
      const id = crypto.randomUUID();
      await onPatch({ comfyWorkflows: [...workflows, { id, name: file.name.replace(/\.json$/i, "").slice(0, 120), description: "", workflow, positiveNode: "", negativeNode: "" }] });
      setStatus({ id, ok: true, text: t("novel.setup.workflowLoaded") });
    } catch (error) {
      setStatus({ id: target || "", ok: false, text: error instanceof SyntaxError ? t("novel.setup.workflowInvalid") : error instanceof Error ? error.message : String(error) });
    }
  }

  async function check(preset: ComfyWorkflowPreset) {
    if (checking) return;
    setChecking(preset.id);
    try {
      const result = await api.settingsComfyCheck(settings.comfyUrl, preset);
      const ok = result.reachable && result.workflowOk;
      setStatus({ id: preset.id, ok, text: ok ? t("novel.comfyOk").replace("{node}", result.positiveNode || "?")
        : t(result.reachable ? "novel.comfyWorkflowBad" : "novel.comfyUnreachable").replace("{error}", result.error || "") });
    } catch (error) {
      setStatus({ id: preset.id, ok: false, text: t("novel.comfyUnreachable").replace("{error}", error instanceof Error ? error.message : String(error)) });
    } finally { setChecking(""); }
  }

  const statusLine = (id: string) => status?.id === id
    ? <p role={status.ok ? "status" : "alert"} className={`settings-group-note${status.ok ? "" : " is-error"}`}>{status.text}</p> : null;

  return (
    <SettingsGroup id="settings-comfyui" title={t("settings.comfy")} description={t("settings.comfyDesc")}
      actions={<button type="button" className="setting-inline-button" disabled={workflows.length >= MAX_COMFY_WORKFLOWS} onClick={() => { replaceId.current = null; fileInput.current?.click(); }}>{t("settings.comfyAddWorkflow")}</button>}>
      <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" aria-label={t("settings.comfyAddWorkflow")}
        onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = ""; }} />
      <SettingRow label={t("novel.comfyUrl")} description={t("novel.setup.comfyHint")}>
        <InputField value={settings.comfyUrl || ""} onChange={(value) => void onPatch({ comfyUrl: value })} placeholder="http://127.0.0.1:8188" {...autosaveProps} />
      </SettingRow>
      <SettingRow toggle label={t("settings.comfyChatTool")} description={t("settings.comfyChatToolDesc")}>
        <ToggleSwitch ariaLabel={t("settings.comfyChatTool")} checked={settings.comfyChatToolEnabled === true} onChange={(event) => void onPatch({ comfyChatToolEnabled: event.target.checked })} />
      </SettingRow>
      <SettingRow label={t("settings.comfyChatToolDescription")}
        description={t("settings.comfyChatToolDescriptionHint").replace("{count}", String(MAX_COMFY_CHAT_TOOL_DESCRIPTION_CHARS))}>
        <div className="flex w-full flex-col items-end gap-1.5">
          <TextareaField rows={3} value={settings.comfyChatToolDescription || ""} placeholder={DEFAULT_COMFY_CHAT_TOOL_DESCRIPTION}
            onChange={(value) => void onPatch({ comfyChatToolDescription: value })} {...autosaveProps} />
          <button type="button" className="setting-inline-button" disabled={!settings.comfyChatToolDescription}
            onClick={() => void onPatch({ comfyChatToolDescription: "" })}>{t("settings.comfyChatToolDescriptionReset")}</button>
        </div>
      </SettingRow>
      {!workflows.length && <p className="settings-group-note">{t("settings.comfyEmpty")}</p>}
      {statusLine("")}
      {workflows.map((preset) => (
        <div key={preset.id} className="settings-group-block">
          <h4 className="settings-subheading">{preset.name}{preset.id === defaultId ? ` · ${t("settings.comfyDefault")}` : ""}
            <span className="ml-2 text-[10px] font-normal text-text-tertiary">{Object.keys(preset.workflow).length} {t("novel.setup.workflowNodes")}</span>
          </h4>
          <SettingRow label={t("settings.comfyName")}>
            <InputField value={preset.name} onChange={(value) => void update(preset.id, { name: value })} {...autosaveProps} />
          </SettingRow>
          <SettingRow label={t("settings.comfyWorkflowDesc")} description={t("settings.comfyWorkflowDescHint")}>
            <InputField value={preset.description} onChange={(value) => void update(preset.id, { description: value })} placeholder={t("settings.comfyWorkflowDescPlaceholder")} {...autosaveProps} />
          </SettingRow>
          <SettingRow label={t("novel.positiveNode")} description={t("novel.workflowHint")}>
            <InputField value={preset.positiveNode} onChange={(value) => void update(preset.id, { positiveNode: value })} placeholder={t("settings.comfyAuto")} {...autosaveProps} />
          </SettingRow>
          <SettingRow label={t("novel.negativeNode")}>
            <InputField value={preset.negativeNode} onChange={(value) => void update(preset.id, { negativeNode: value })} placeholder={t("settings.comfyAuto")} {...autosaveProps} />
          </SettingRow>
          <div className="flex flex-wrap gap-2 pt-2">
            <button type="button" className="setting-inline-button" disabled={Boolean(checking)} onClick={() => void check(preset)}>{t(checking === preset.id ? "novel.comfyChecking" : "novel.comfyCheck")}</button>
            <button type="button" className="setting-inline-button" disabled={preset.id === defaultId} onClick={() => void onPatch({ comfyDefaultWorkflowId: preset.id })}>{t("settings.comfyMakeDefault")}</button>
            <button type="button" className="setting-inline-button" onClick={() => { replaceId.current = preset.id; fileInput.current?.click(); }}>{t("novel.setup.replaceWorkflow")}</button>
            <button type="button" className="setting-inline-button" onClick={() => { if (window.confirm(t("settings.comfyDeleteConfirm").replace("{name}", preset.name))) void onPatch({ comfyWorkflows: workflows.filter((item) => item.id !== preset.id) }); }}>{t("settings.comfyDelete")}</button>
          </div>
          {statusLine(preset.id)}
        </div>
      ))}
    </SettingsGroup>
  );
}
