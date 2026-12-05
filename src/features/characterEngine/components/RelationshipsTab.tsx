import { useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { CE_RELATIONSHIP_DIMENSIONS, type CeRelationshipDimension, type CeRelationshipState } from "../../../shared/types/characterEngine";
import { errorText, signedPercent, tk } from "../labels";
import type { CeTabProps } from "./tabProps";
import { EventHistory } from "./EventHistory";
import { StateBar } from "./StateBar";
import { FreezeToggle, ValueEditor } from "./ValueEditor";

const NEGATIVE = new Set<CeRelationshipDimension>(["resentment", "suspicion", "fear", "rivalry"]);
const unitRange = (): [number, number] => [0, 1];

/** Directed relationships of this character: stable values, the momentary reaction on top, and history. */
export function RelationshipsTab({ chatId, branchId, characterId, data, busy, onData, reload, onError }: CeTabProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const relationships = data.state.relationships;
  const frozen = new Set(data.frozen);

  async function save(rel: CeRelationshipState, values: Partial<Record<CeRelationshipDimension, number>>) {
    setSaving(true);
    try {
      onData(await api.ceSetState(chatId, branchId, characterId, { relationship: { target: rel.target, name: rel.targetName, values } }));
      setEditing(null);
    } catch (err) {
      onError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleFreeze(target: string, key: CeRelationshipDimension) {
    const id = `relationship.${target}.${key}`;
    const next = frozen.has(id) ? data.frozen.filter((item) => item !== id) : [...data.frozen, id];
    try {
      onData(await api.ceSetFrozen(chatId, branchId, characterId, next));
    } catch (err) {
      onError(errorText(err));
    }
  }

  if (!data.subsystems.relationships) return <p className="text-xs text-text-tertiary">{t("ce.subsystemOff")}</p>;
  if (!relationships.length) return <p className="text-xs text-text-tertiary">{t("ce.noRelationships")}</p>;

  return (
    <div className="space-y-4">
      <p className="text-[11px] text-text-tertiary">{t("ce.relationshipsHint")}</p>
      {relationships.map((rel) => (
        <section key={rel.target} className="rounded-lg border border-border-subtle bg-bg-primary p-3">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-sm font-medium text-text-primary">{t("ce.towards").replace("{name}", rel.targetName)}</h4>
              {rel.lastInterpretation && <p className="mt-0.5 text-[11px] italic text-text-secondary">“{rel.lastInterpretation}”</p>}
              <p className="mt-0.5 text-[10px] text-text-tertiary">{t("ce.interactions").replace("{count}", String(rel.interactions))}</p>
            </div>
            {editing !== rel.target && (
              <button type="button" className="shrink-0 text-[11px] text-text-secondary hover:text-text-primary" disabled={busy} onClick={() => setEditing(rel.target)}>
                {t("ce.editValues")}
              </button>
            )}
          </div>
          {editing === rel.target ? (
            <ValueEditor keys={CE_RELATIONSHIP_DIMENSIONS} values={rel.stable} range={unitRange} labelPrefix="ce.rel." saving={saving}
              onSave={(values) => save(rel, values)} onCancel={() => setEditing(null)} />
          ) : (
            <div className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">
              {CE_RELATIONSHIP_DIMENSIONS.map((key) => {
                const label = t(tk(`ce.rel.${key}`));
                const momentary = rel.momentary[key];
                return (
                  <StateBar key={key} label={label} value={rel.effective[key]} marker={rel.stable[key]} tone={NEGATIVE.has(key) ? "danger" : "accent"}
                    trailing={(
                      <>
                        <span className="w-8 text-right text-[10px] tabular-nums text-text-tertiary" title={t("ce.momentary")}>
                          {Math.abs(momentary) >= 0.01 ? signedPercent(momentary) : ""}
                        </span>
                        <FreezeToggle frozen={frozen.has(`relationship.${rel.target}.${key}`)} label={`${rel.targetName} · ${label}`} disabled={busy}
                          onToggle={() => { void toggleFreeze(rel.target, key); }} />
                      </>
                    )} />
                );
              })}
            </div>
          )}
          <details className="mt-3">
            <summary className="cursor-pointer text-[11px] text-text-secondary">{t("ce.relationshipHistory")}</summary>
            <div className="mt-2">
              <EventHistory events={data.relationshipHistory.filter((event) => event.target === rel.target)} labelPrefix="ce.rel."
                onChanged={reload} onError={onError} emptyText={t("ce.noEvents")} />
            </div>
          </details>
        </section>
      ))}
    </div>
  );
}
