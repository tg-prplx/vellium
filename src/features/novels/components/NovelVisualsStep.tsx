import type {NovelConfig,NovelImagePov} from "../../../shared/types/novels";
import {novelComfySource} from "../../../shared/types/novels";
import {NovelStyleSwitch} from "./NovelStyleSwitch";
import {NovelComfyCheck} from "./NovelComfyCheck";
import { useRef, useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { isComfyApiWorkflow, MAX_COMFY_WORKFLOWS, MAX_COMFY_WORKFLOW_CHARS, type ComfySettings, type ComfyWorkflowPreset } from "../../../shared/types/comfy";
import { NovelNumberField, type SetupFieldsProps } from "./SetupFields";
export function NovelVisualsStep({ config, patch, comfy, onComfySettings }: SetupFieldsProps & { comfy: ComfySettings | null; onComfySettings: () => void }) {
  const { t } = useI18n(); const props = { config, patch };
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState(""); const [error, setError] = useState(""); const [saving, setSaving] = useState(false);
  const source = novelComfySource(config);
  async function readWorkflow(file: File) {
    if (file.size > MAX_COMFY_WORKFLOW_CHARS) throw new Error(t("novel.workflowTooLarge"));
    const workflow: unknown = JSON.parse(await file.text());
    if (!isComfyApiWorkflow(workflow)) throw new Error(t("novel.setup.workflowInvalid"));
    return workflow;
  }
  /** Append a workflow to Settings and point this novel at it; the broadcast refreshes `comfy`. */
  async function saveToSettings(preset: Omit<ComfyWorkflowPreset, "id" | "description">) {
    if (!comfy || saving) return;
    if (comfy.comfyWorkflows.length >= MAX_COMFY_WORKFLOWS) throw new Error(t("settings.comfyTooMany").replace("{count}", String(MAX_COMFY_WORKFLOWS)));
    setSaving(true);
    try {
      const id = crypto.randomUUID();
      const updated = await api.settingsUpdate({ comfyWorkflows: [...comfy.comfyWorkflows, { ...preset, id, description: "" }] });
      window.dispatchEvent(new CustomEvent("settings-change", { detail: updated }));
      patch({ comfySource: "global", comfyWorkflowId: id });
    } finally { setSaving(false); }
  }
  async function importWorkflow(file: File | undefined, target: "settings" | "novel") {
    if (!file) return;
    try {
      const workflow = await readWorkflow(file);
      if (target === "settings") await saveToSettings({ name: file.name.replace(/\.json$/i, "").slice(0, 120), workflow, positiveNode: "", negativeNode: "" });
      else { patch({ workflow }); setFileName(file.name); }
      setError("");
    } catch (e) { setError(e instanceof SyntaxError ? t("novel.setup.workflowInvalid") : e instanceof Error ? e.message : String(e)); }
  }
  const settingsFile = useRef<HTMLInputElement>(null);
  const defaultPreset = comfy?.comfyWorkflows.find((item) => item.id === comfy.comfyDefaultWorkflowId) || comfy?.comfyWorkflows[0];
  return <>
    <div className="novel-step-intro"><h2>{t("novel.setup.visualsHeading")}</h2><p>{t("novel.setup.visualsHint")}</p></div>
    <div className="novel-choice-modes" role="group" aria-label={t("novel.visuals")}>
      <button type="button" aria-pressed={!config.imagesEnabled} onClick={() => patch({ imagesEnabled: false })}><b>{t("novel.setup.textOnly")}</b><span>{t("novel.setup.textOnlyHint")}</span></button>
      <button type="button" aria-pressed={config.imagesEnabled} onClick={() => patch({ imagesEnabled: true })}><b>{t("novel.setup.withImages")}</b><span>{t("novel.setup.withImagesHint")}</span></button>
    </div>
    {!config.imagesEnabled ? <div className="novel-text-only-note"><span aria-hidden="true">Aa</span><div><h3>{t("novel.setup.textReady")}</h3><p>{t("novel.setup.canAddImagesLater")}</p></div></div> : <div className="novel-visual-settings">
      <div className="novel-field"><span>{t("novel.comfySource")}</span>
        <div className="novel-choice-modes" role="group" aria-label={t("novel.comfySource")}>
          {(["global", "custom"] as const).map((mode) => <button key={mode} type="button" aria-pressed={source === mode} onClick={() => patch({ comfySource: mode })}><b>{t(`novel.comfySource.${mode}`)}</b><span>{t(`novel.comfySourceHint.${mode}`)}</span></button>)}
        </div>
      </div>
      <input ref={settingsFile} className="novel-workflow-file-input" tabIndex={-1} aria-label={t("novel.addWorkflowToSettings")} type="file" accept=".json,application/json" onChange={(e) => { void importWorkflow(e.target.files?.[0], "settings"); e.target.value = ""; }} />
      {source === "global" ? <div className="novel-field novel-workflow-upload"><span>{t("novel.settingsWorkflow")}</span>
        {!comfy ? <p>{t("chat.loading")}</p> : comfy.comfyWorkflows.length ? <>
          <select aria-label={t("novel.settingsWorkflow")} value={comfy.comfyWorkflows.some((item) => item.id === config.comfyWorkflowId) ? config.comfyWorkflowId : ""} onChange={(e) => patch({ comfyWorkflowId: e.target.value })}>
            <option value="">{t("novel.settingsWorkflowDefault").replace("{name}", defaultPreset?.name || "")}</option>
            {comfy.comfyWorkflows.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <p>{t("novel.settingsWorkflowHint").replace("{url}", comfy.comfyUrl)}</p>
        </> : <p>{t("novel.settingsWorkflowEmpty")}</p>}
        <div className="novel-workflow-actions">
          <button className="novel-workflow-file-action" type="button" disabled={!comfy || saving} onClick={() => settingsFile.current?.click()}>{t("novel.addWorkflowToSettings")}</button>
          <button className="novel-workflow-file-action" type="button" onClick={onComfySettings}>{t("novel.manageWorkflows")}</button>
        </div>
      </div> : <>
        <label className="novel-field"><span>{t("novel.comfyUrl")}</span><input aria-label={t("novel.comfyUrl")} value={config.comfyUrl} placeholder="http://127.0.0.1:8188" onChange={(e) => patch({ comfyUrl: e.target.value })} /><p>{t("novel.setup.comfyHint")}</p></label>
        <div className="novel-field novel-workflow-upload"><span>{t("novel.workflow")}</span>
          <input ref={fileInput} className="novel-workflow-file-input" tabIndex={-1} aria-label={t("novel.workflow")} type="file" accept=".json,application/json" onChange={(e) => { void importWorkflow(e.target.files?.[0], "novel"); e.target.value = ""; }} />
          <div className="novel-workflow-actions">
            <button className="novel-workflow-file-action" type="button" onClick={() => fileInput.current?.click()}>{t(config.workflow ? "novel.setup.replaceWorkflow" : "novel.setup.chooseWorkflow")}</button>
            {config.workflow && <button className="novel-workflow-file-action" type="button" disabled={!comfy || saving}
              onClick={() => { const workflow = config.workflow; if (workflow) void saveToSettings({ name: (fileName.replace(/\.json$/i, "") || t("novel.setup.workflowLoaded")).slice(0, 120), workflow, positiveNode: config.positiveNode, negativeNode: config.negativeNode }).catch((e) => setError(e instanceof Error ? e.message : String(e))); }}>{t("novel.saveWorkflowToSettings")}</button>}
          </div>
          {config.workflow && <p className="novel-workflow-success" role="status">✓ {fileName || t("novel.setup.workflowLoaded")} · {Object.keys(config.workflow).length} {t("novel.setup.workflowNodes")}</p>}
          <p>{t("novel.setup.workflowHelp")}</p>
        </div>
      </>}
      {error && <p role="alert" className="novel-error">{error}</p>}
      <NovelComfyCheck config={config} />
      <div className="novel-field"><span>{t("novel.visualMode")}</span>
        <div className="novel-choice-modes" role="group" aria-label={t("novel.visualMode")}>
          {(["shots", "layers"] as const).map((mode) => <button key={mode} type="button" disabled={mode === "layers" && config.generationMode !== "lite"} aria-pressed={(config.visualMode === "layers" && config.generationMode === "lite" ? "layers" : "shots") === mode} onClick={() => patch({ visualMode: mode })}><b>{t(`novel.visualMode.${mode}`)}</b><span>{t(`novel.visualModeHint.${mode}`)}</span></button>)}
        </div>
        {config.generationMode !== "lite" && <p>{t("novel.visualModeLiteOnly")}</p>}
      </div>
      {config.generationMode === "lite" && <label className="novel-field novel-check-field"><span><input type="checkbox" checked={config.inlinePictures === true} onChange={(e) => patch({ inlinePictures: e.target.checked })} /> {t("novel.inlinePictures")}</span><p>{t("novel.inlinePicturesHint")}</p></label>}
      <label className="novel-field"><span>{t("novel.imagePov")}</span><select aria-label={t("novel.imagePov")} value={config.imagePov||"dynamic"} onChange={e=>patch({imagePov:e.target.value as NovelImagePov})}>{(["first","third","over-shoulder","dynamic"] as const).map(mode=><option key={mode} value={mode}>{t(`novel.imagePov.${mode}`)}</option>)}</select><p>{t("novel.imagePovHint")}</p></label>
      {(config.imagePov==="first"||config.imagePov==="over-shoulder") && <label className="novel-field"><span>{t("novel.imageViewpoint")}</span><input aria-label={t("novel.imageViewpoint")} value={config.imagePovCharacter||""} onChange={e=>patch({imagePovCharacter:e.target.value})} placeholder={t("novel.viewpointHint")}/></label>}
      <NovelStyleSwitch {...props} />
      <label className="novel-field"><span>{t("novel.imageRating")}</span><select aria-label={t("novel.imageRating")} value={config.imageRating||"auto"} onChange={(e)=>patch({imageRating:e.target.value as NovelConfig["imageRating"]})}>{(["auto","sensitive","safe"] as const).map(v=><option key={v} value={v}>{t(`novel.imageRating.${v}`)}</option>)}</select><p>{t("novel.imageRatingHint")}</p></label>
      <NovelNumberField {...props} name="imagesPerScene" label="novel.frames" min={1} max={4} /><p className="novel-hint">{t("novel.framePlanHint")}</p>
      <details className="novel-advanced"><summary>{t("novel.setup.advancedImages")}</summary>
        <div className="novel-form-grid"><NovelNumberField {...props} name="width" label="novel.width" min={256} max={2048} /><NovelNumberField {...props} name="height" label="novel.height" min={256} max={2048} /></div>
        {source === "custom" && <><p className="novel-hint">{t("novel.workflowHint")}</p>
          <div className="novel-form-grid"><label className="novel-field"><span>{t("novel.positiveNode")}</span><input value={config.positiveNode} onChange={(e) => patch({ positiveNode: e.target.value })} /></label><label className="novel-field"><span>{t("novel.negativeNode")}</span><input value={config.negativeNode} onChange={(e) => patch({ negativeNode: e.target.value })} /></label></div></>}
        <label className="novel-hint"><input type="checkbox" checked={config.overrideWorkflowNegative === true} onChange={e=>patch({overrideWorkflowNegative:e.target.checked})} /> {t("novel.overrideNegative")}</label>
        {config.overrideWorkflowNegative && <label className="novel-field"><span>{t("novel.negativePrompt")}</span><textarea value={config.negativePrompt} onChange={(e) => patch({ negativePrompt: e.target.value })} /></label>}
      </details>
      <button className="novel-link" type="button" onClick={() => patch({ imagesEnabled: false })}>{t("novel.setup.skipImages")}</button>
    </div>}
  </>;
}
