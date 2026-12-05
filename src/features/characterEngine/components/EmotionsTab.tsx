import { useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { CE_CORE_DIMENSIONS, CE_EMOTIONS, type CeEmotionKey } from "../../../shared/types/characterEngine";
import { emotionRange, errorText, percent, tk } from "../labels";
import type { CeTabProps } from "./tabProps";
import { EventHistory } from "./EventHistory";
import { StateBar } from "./StateBar";
import { FreezeToggle, ValueEditor } from "./ValueEditor";

const ALL_KEYS: CeEmotionKey[] = [...CE_CORE_DIMENSIONS, ...CE_EMOTIONS];

/** Mood, the five affect dimensions, every emotion (several can be high at once) and their history. */
export function EmotionsTab({ chatId, branchId, characterId, data, busy, onData, reload, onError }: CeTabProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const emotions = data.state.emotions;
  const frozen = new Set(data.frozen);
  const disabled = !data.subsystems.emotions;

  async function save(changed: Partial<Record<CeEmotionKey, number>>) {
    setSaving(true);
    try {
      onData(await api.ceSetState(chatId, branchId, characterId, { emotions: changed }));
      setEditing(false);
    } catch (err) {
      onError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleFreeze(key: CeEmotionKey) {
    const id = `emotion.${key}`;
    const next = frozen.has(id) ? data.frozen.filter((item) => item !== id) : [...data.frozen, id];
    try {
      onData(await api.ceSetFrozen(chatId, branchId, characterId, next));
    } catch (err) {
      onError(errorText(err));
    }
  }

  const row = (key: CeEmotionKey) => {
    const [min, max] = emotionRange(key);
    const label = t(tk(`ce.emotion.${key}`));
    return (
      <StateBar key={key} label={label} value={emotions.values[key]} min={min} max={max} marker={emotions.baseline[key]}
        trailing={<FreezeToggle frozen={frozen.has(`emotion.${key}`)} label={label} disabled={busy} onToggle={() => { void toggleFreeze(key); }} />} />
    );
  };

  return (
    <div className="space-y-4">
      {disabled && <p className="text-xs text-text-tertiary">{t("ce.subsystemOff")}</p>}
      <section className="rounded-lg border border-border-subtle bg-bg-primary p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-text-primary">{t("ce.currentMood")}</h4>
          {!editing && <button type="button" className="text-[11px] text-text-secondary hover:text-text-primary" disabled={busy || disabled} onClick={() => setEditing(true)}>{t("ce.editValues")}</button>}
        </div>
        <p className="text-xs text-text-secondary">{data.state.moodSummary || t("ce.moodNeutral")}</p>
        <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-text-tertiary">
          <span>{t("ce.tension")}: {percent(emotions.tension)}</span>
          <span>{t("ce.longMood")}: {emotions.mood >= 0.15 ? t("ce.moodPositive") : emotions.mood <= -0.15 ? t("ce.moodNegative") : t("ce.moodEven")}</span>
          <span>{t("ce.baselineMarker")}</span>
        </div>
      </section>

      {editing ? (
        <ValueEditor keys={ALL_KEYS} values={emotions.values} range={emotionRange} labelPrefix="ce.emotion." saving={saving}
          onSave={save} onCancel={() => setEditing(false)} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="space-y-1.5">
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("ce.coreDimensions")}</h4>
            {CE_CORE_DIMENSIONS.map(row)}
          </section>
          <section className="space-y-1.5">
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("ce.emotions")}</h4>
            {CE_EMOTIONS.map(row)}
          </section>
        </div>
      )}

      <section>
        <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("ce.emotionHistory")}</h4>
        <EventHistory events={data.emotionHistory} labelPrefix="ce.emotion." onChanged={reload} onError={onError} emptyText={t("ce.noEvents")} />
      </section>
    </div>
  );
}
