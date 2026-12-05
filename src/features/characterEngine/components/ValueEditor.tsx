import { useEffect, useState } from "react";
import { useI18n } from "../../../shared/i18n";
import { tk } from "../labels";

/** Manual edit of a group of values: sliders with Save / Cancel. Saving writes one manual event. */
export function ValueEditor<K extends string>({ keys, values, range, labelPrefix, onSave, onCancel, saving }: {
  keys: readonly K[];
  values: Record<K, number>;
  range: (key: K) => [number, number];
  labelPrefix: string;
  onSave: (changed: Partial<Record<K, number>>) => Promise<void>;
  onCancel: () => void;
  saving: boolean;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<Record<K, number>>(values);
  useEffect(() => { setDraft(values); }, [values]);
  const changed = keys.filter((key) => Math.abs(draft[key] - values[key]) > 0.004);

  return (
    <div className="ce-value-editor space-y-1.5 rounded-lg border border-accent-border bg-bg-secondary p-3">
      {keys.map((key) => {
        const [min, max] = range(key);
        return (
          <label key={key} className="flex items-center gap-2 text-[11px]">
            <span className="w-24 shrink-0 truncate text-text-secondary">{t(tk(`${labelPrefix}${key}`))}</span>
            <input type="range" min={min} max={max} step={0.01} value={draft[key]} className="min-w-0 flex-1"
              aria-label={t(tk(`${labelPrefix}${key}`))}
              onChange={(event) => setDraft((prev) => ({ ...prev, [key]: Number(event.target.value) }))} />
            <output className="w-9 text-right tabular-nums text-text-tertiary">{Math.round(draft[key] * 100)}</output>
          </label>
        );
      })}
      <p className="text-[10px] text-text-tertiary">{t("ce.manualEditHint")}</p>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className="vellium-button vellium-button-ghost" onClick={onCancel} disabled={saving}>{t("chat.cancel")}</button>
        <button type="button" className="vellium-button vellium-button-primary" disabled={saving || changed.length === 0}
          onClick={() => { void onSave(Object.fromEntries(changed.map((key) => [key, draft[key]])) as Partial<Record<K, number>>); }}>
          {t(saving ? "ce.saving" : "ce.saveValues")}
        </button>
      </div>
    </div>
  );
}

/** Small lock toggle for freezing one parameter. */
export function FreezeToggle({ frozen, label, onToggle, disabled }: { frozen: boolean; label: string; onToggle: () => void; disabled?: boolean }) {
  const { t } = useI18n();
  const text = `${t(frozen ? "ce.unfreeze" : "ce.freeze")}: ${label}`;
  return (
    <button type="button" onClick={onToggle} disabled={disabled} aria-pressed={frozen} aria-label={text} title={text}
      className={`ce-freeze-toggle shrink-0 rounded p-0.5 ${frozen ? "text-accent" : "text-text-tertiary hover:text-text-primary"} disabled:opacity-40`}>
      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        {frozen
          ? <path strokeLinecap="round" strokeLinejoin="round" d="M7 11V8a5 5 0 0110 0v3M6 11h12v9H6z" />
          : <path strokeLinecap="round" strokeLinejoin="round" d="M7 11V8a5 5 0 019.6-2M6 11h12v9H6z" />}
      </svg>
    </button>
  );
}
