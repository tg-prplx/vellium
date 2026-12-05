import { useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { CE_CORE_DIMENSIONS, CE_EMOTIONS, CE_SUBSYSTEMS, CE_TRAITS, type CeCharacterProfile, type CeSessionOverview, type CeSubsystem, type CeSubsystemFlags, type CeTrait } from "../../../shared/types/characterEngine";
import { emotionRange, errorText, percent, tk } from "../labels";
import type { CeTabProps } from "./tabProps";

type Override = "" | "on" | "off";
const RESETTABLE = CE_SUBSYSTEMS.filter((item) => item !== "personality");

function overrideOf(flags: Partial<CeSubsystemFlags>, key: CeSubsystem): Override {
  return flags[key] === true ? "on" : flags[key] === false ? "off" : "";
}

function withOverride(flags: Partial<CeSubsystemFlags>, key: CeSubsystem, value: Override): Partial<CeSubsystemFlags> {
  const next = { ...flags };
  if (value === "") delete next[key];
  else next[key] = value === "on";
  return next;
}

function Slider({ label, hint, value, onChange }: { label: string; hint?: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="block text-[11px]">
      <span className="flex items-center justify-between text-text-secondary"><span>{label}</span><span className="tabular-nums text-text-tertiary">{percent(value)}</span></span>
      <input type="range" min={0} max={1} step={0.05} value={value} aria-label={label} className="w-full" onChange={(event) => onChange(Number(event.target.value))} />
      {hint && <span className="block text-[10px] text-text-tertiary">{hint}</span>}
    </label>
  );
}

/** Character profile (shared by all chats), this chat's overrides, maintenance actions and resets. */
export function CharacterSettingsTab({ chatId, branchId, characterId, data, busy, onData, reload, onError, overview, onOverviewChange, onRefreshOverview }: CeTabProps & {
  overview: CeSessionOverview;
  onOverviewChange: (overview: CeSessionOverview) => void;
  onRefreshOverview: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [profile, setProfile] = useState<CeCharacterProfile>(data.profile);
  const [valuesText, setValuesText] = useState(data.profile.values.join(", "));
  const savedProfile = useRef(JSON.stringify(data.profile));
  const [saving, setSaving] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const serialized = JSON.stringify(data.profile);
    if (serialized !== savedProfile.current) {
      savedProfile.current = serialized;
      setProfile(data.profile);
      setValuesText(data.profile.values.join(", "));
    }
  }, [data.profile]);

  const dirty = JSON.stringify(profile) !== JSON.stringify(data.profile) || valuesText !== data.profile.values.join(", ");
  const session = overview.session;
  const absent = session.absentCharacterIds.includes(characterId);

  async function saveProfile() {
    if (saving || busy || working) return;
    setSaving(true);
    try {
      const { characterId: _id, updatedAt: _at, ...patch } = profile;
      await api.cePatchProfile(characterId, { ...patch, values: valuesText.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 12) });
      await reload();
      await onRefreshOverview();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function patchSession(patch: Parameters<typeof api.cePatchSession>[2]) {
    if (saving || busy || working) return;
    setSaving(true);
    try {
      onOverviewChange(await api.cePatchSession(chatId, branchId, patch));
      await reload();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function action(key: string, run: () => Promise<unknown>, done?: string) {
    if (working) return;
    setWorking(key);
    setNotice("");
    try {
      await run();
      await onRefreshOverview();
      await reload();
      if (done) setNotice(done);
    } catch (err) {
      onError(errorText(err));
    } finally {
      setWorking(null);
      setConfirm(null);
    }
  }

  const traitLocked = (trait: CeTrait) => profile.lockedTraits.includes(trait);
  const subsystemSelect = (flags: Partial<CeSubsystemFlags>, key: CeSubsystem, onChange: (value: Override) => void) => (
    <select aria-label={t(tk(`ce.subsystem.${key}`))} value={overrideOf(flags, key)} onChange={(event) => onChange(event.target.value as Override)} className="ui-field px-1.5 py-0.5 text-[11px]">
      <option value="">{t("ce.inherit")}</option>
      <option value="on">{t("ce.on")}</option>
      <option value="off">{t("ce.off")}</option>
    </select>
  );

  return (
    <fieldset disabled={busy || saving || Boolean(working)} className="grid gap-5 lg:grid-cols-2 disabled:opacity-70">
      <section className="space-y-3 rounded-lg border border-border-subtle bg-bg-primary p-3">
        <div>
          <h4 className="text-xs font-semibold text-text-primary">{t("ce.profileTitle")}</h4>
          <p className="text-[11px] text-text-tertiary">{t("ce.profileHint")}</p>
        </div>
        <label className="flex items-center justify-between text-xs text-text-secondary">
          {t("ce.profileEnabled")}
          <input type="checkbox" checked={profile.enabled} onChange={(event) => setProfile({ ...profile, enabled: event.target.checked })} />
        </label>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
          {CE_SUBSYSTEMS.map((key) => (
            <label key={key} className="flex items-center justify-between gap-2 text-[11px] text-text-secondary">
              <span className="truncate">{t(tk(`ce.subsystem.${key}`))}</span>
              {subsystemSelect(profile.subsystems, key, (value) => setProfile({ ...profile, subsystems: withOverride(profile.subsystems, key, value) }))}
            </label>
          ))}
        </div>
        <div className="space-y-2">
          <h5 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("ce.temperament")}</h5>
          {CE_TRAITS.map((trait) => (
            <div key={trait} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Slider label={t(tk(`ce.trait.${trait}`))} value={profile.traits[trait]} onChange={(value) => setProfile({ ...profile, traits: { ...profile.traits, [trait]: value } })} />
              </div>
              <label className="mb-1 flex items-center gap-1 text-[10px] text-text-tertiary" title={t("ce.lockTraitHint")}>
                <input type="checkbox" checked={traitLocked(trait)} onChange={(event) => setProfile({
                  ...profile,
                  lockedTraits: event.target.checked ? [...profile.lockedTraits, trait] : profile.lockedTraits.filter((item) => item !== trait)
                })} />
                {t("ce.locked")}
              </label>
            </div>
          ))}
          <Slider label={t("ce.inertia")} hint={t("ce.inertiaHint")} value={profile.inertia} onChange={(value) => setProfile({ ...profile, inertia: value })} />
          <Slider label={t("ce.forgiveness")} hint={t("ce.forgivenessHint")} value={profile.forgiveness} onChange={(value) => setProfile({ ...profile, forgiveness: value })} />
          <Slider label={t("ce.thinSkin")} hint={t("ce.thinSkinHint")} value={profile.thinSkin} onChange={(value) => setProfile({ ...profile, thinSkin: value })} />
          <label className="block text-[11px] text-text-secondary">
            {t("ce.values")}
            <input value={valuesText} placeholder={t("ce.valuesPlaceholder")} aria-label={t("ce.values")}
              onChange={(event) => setValuesText(event.target.value)}
              className="ui-field mt-1 w-full px-2 py-1 text-xs" />
          </label>
          <details className="space-y-2">
            <summary className="cursor-pointer text-xs text-text-secondary">{t("ce.emotionProfile")}</summary>
            <div className="grid grid-cols-[1fr_5rem_5rem] gap-2 text-[10px] text-text-tertiary">
              <span>{t("ce.emotions")}</span><span>{t("ce.baseline")}</span><span>{t("ce.sensitivity")}</span>
              {[...CE_CORE_DIMENSIONS, ...CE_EMOTIONS].map((key) => {
                const [min, max] = emotionRange(key);
                return <div key={key} className="contents">
                  <span>{t(tk(`ce.emotion.${key}`))}</span>
                  <input type="number" min={min} max={max} step={0.05} aria-label={`${t(tk(`ce.emotion.${key}`))} · ${t("ce.baseline")}`} value={profile.baseline[key] ?? data.state.emotions.baseline[key]}
                    onChange={(event) => { if (event.target.value) setProfile({ ...profile, baseline: { ...profile.baseline, [key]: Number(event.target.value) } }); }} className="ui-field w-full px-1 py-0.5" />
                  <input type="number" min={0.2} max={2.5} step={0.05} aria-label={`${t(tk(`ce.emotion.${key}`))} · ${t("ce.sensitivity")}`} value={profile.sensitivity[key] ?? 1}
                    onChange={(event) => { if (event.target.value) setProfile({ ...profile, sensitivity: { ...profile.sensitivity, [key]: Number(event.target.value) } }); }} className="ui-field w-full px-1 py-0.5" />
                </div>;
              })}
            </div>
            <button type="button" className="text-[11px] text-text-secondary hover:text-text-primary" onClick={() => setProfile({ ...profile, baseline: {}, sensitivity: {} })}>{t("ce.resetEmotionProfile")}</button>
          </details>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="vellium-button vellium-button-ghost" disabled={!dirty || saving} onClick={() => { setProfile(data.profile); setValuesText(data.profile.values.join(", ")); }}>{t("chat.cancel")}</button>
          <button type="button" className="vellium-button vellium-button-primary" disabled={!dirty || saving} onClick={() => { void saveProfile(); }}>{t(saving ? "ce.saving" : "ce.saveProfile")}</button>
        </div>
      </section>

      <div className="space-y-5">
        <section className="space-y-2 rounded-lg border border-border-subtle bg-bg-primary p-3">
          <h4 className="text-xs font-semibold text-text-primary">{t("ce.chatOverrides")}</h4>
          <label className="flex items-center justify-between text-xs text-text-secondary">
            <span>{t("ce.presentInScene")}<span className="block text-[10px] text-text-tertiary">{t("ce.presentInSceneHint")}</span></span>
            <input type="checkbox" checked={!absent} onChange={(event) => {
              const ids = event.target.checked ? session.absentCharacterIds.filter((id) => id !== characterId) : [...session.absentCharacterIds, characterId];
              void patchSession({ absentCharacterIds: ids });
            }} />
          </label>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            {CE_SUBSYSTEMS.map((key) => (
              <label key={key} className="flex items-center justify-between gap-2 text-[11px] text-text-secondary">
                <span className="truncate">{t(tk(`ce.subsystem.${key}`))}</span>
                {subsystemSelect(session.subsystems, key, (value) => { void patchSession({ subsystems: withOverride(session.subsystems, key, value) }); })}
              </label>
            ))}
          </div>
          <p className="text-[10px] text-text-tertiary">{t("ce.effectiveHint")}</p>
          {data.frozen.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-text-tertiary">
              <span>{t("ce.frozenCount").replace("{count}", String(data.frozen.length))}</span>
              <button type="button" className="hover:text-text-primary" disabled={busy}
                onClick={() => { void api.ceSetFrozen(chatId, branchId, characterId, []).then(onData).catch((err) => onError(errorText(err))); }}>{t("ce.unfreezeAll")}</button>
            </div>
          )}
        </section>

        <section className="space-y-2 rounded-lg border border-border-subtle bg-bg-primary p-3">
          <h4 className="text-xs font-semibold text-text-primary">{t("ce.maintenance")}</h4>
          {!overview.modelAvailable && <p role="alert" className="text-[11px] text-warning">{t("ce.noModel")}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="vellium-button vellium-button-secondary" disabled={busy || Boolean(working) || !overview.modelAvailable}
              onClick={() => { void action("analyze", () => api.ceAnalyze(chatId, branchId), t("ce.analysisStarted")); }}>{t("ce.analyzeNow")}</button>
            <button type="button" className="vellium-button vellium-button-secondary" disabled={busy || Boolean(working) || !overview.modelAvailable}
              onClick={() => { void action("backfill", () => api.ceAnalyze(chatId, branchId, { backfill: true }), t("ce.analysisStarted")); }}>{t("ce.analyzeHistory")}</button>
            {overview.activeJob && (
              <button type="button" className="vellium-button vellium-button-ghost" disabled={Boolean(working)}
                onClick={() => { void action("cancel", () => api.ceCancel(chatId, branchId)); }}>{t("ce.cancel")}</button>
            )}
          </div>
          <p className="text-[10px] text-text-tertiary">{t("ce.analyzeHistoryHint")}</p>
          {confirm === "rebuild" ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-warning">{t("ce.rebuildConfirm")}</span>
              <button type="button" className="vellium-button vellium-button-danger" disabled={Boolean(working)}
                onClick={() => { void action("rebuild", () => api.ceRebuild(chatId, branchId, ""), t("ce.analysisStarted")); }}>{t("ce.rebuild")}</button>
              <button type="button" className="vellium-button vellium-button-ghost" onClick={() => setConfirm(null)}>{t("chat.cancel")}</button>
            </div>
          ) : (
            <button type="button" className="vellium-button vellium-button-ghost" disabled={busy || Boolean(working)} onClick={() => setConfirm("rebuild")}>{t("ce.rebuild")}</button>
          )}
          {notice && <p role="status" className="text-[11px] text-success">{notice}</p>}
        </section>

        <section className="space-y-2 rounded-lg border border-danger-border bg-bg-primary p-3">
          <h4 className="text-xs font-semibold text-text-primary">{t("ce.resetTitle")}</h4>
          <p className="text-[10px] text-text-tertiary">{t("ce.resetHint")}</p>
          <div className="flex flex-wrap gap-1.5">
            {RESETTABLE.map((key) => confirm === `reset:${key}` ? (
              <span key={key} className="flex items-center gap-1 text-[11px]">
                <button type="button" className="vellium-button vellium-button-danger" disabled={Boolean(working)}
                  onClick={() => { void action(`reset:${key}`, async () => { onData(await api.ceResetSubsystem(chatId, branchId, characterId, key)); }); }}>
                  {t("ce.confirmReset").replace("{name}", t(tk(`ce.subsystem.${key}`)))}
                </button>
                <button type="button" className="vellium-button vellium-button-ghost" onClick={() => setConfirm(null)}>{t("chat.cancel")}</button>
              </span>
            ) : (
              <button key={key} type="button" className="vellium-button vellium-button-ghost" disabled={busy || Boolean(working)} onClick={() => setConfirm(`reset:${key}`)}>
                {t(tk(`ce.subsystem.${key}`))}
              </button>
            ))}
          </div>
        </section>
      </div>
    </fieldset>
  );
}
