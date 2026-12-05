import { useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { CE_BELIEF_KINDS, type CeBelief, type CeBeliefKind, type CeBeliefTruth } from "../../../shared/types/characterEngine";
import { errorText, percent, shortDate, tk } from "../labels";
import type { CeTabProps } from "./tabProps";

type Draft = { statement: string; kind: CeBeliefKind; confidence: number; truth: CeBeliefTruth; source: string };

/**
 * What this character believes — subjective, possibly wrong. "Actual truth" is the
 * author's note for false beliefs; the character never learns it from this field.
 */
export function BeliefsTab({ chatId, branchId, characterId, data, busy, reload, onError }: CeTabProps) {
  const { t } = useI18n();
  const [pending, setPending] = useState<string | null>(null);
  const [adding, setAdding] = useState<Draft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showRetracted, setShowRetracted] = useState(false);

  async function run(id: string, action: () => Promise<unknown>) {
    if (pending) return;
    setPending(id);
    try { await action(); await reload(); } catch (err) { onError(errorText(err)); } finally { setPending(null); }
  }

  const patch = (belief: CeBelief, body: Partial<CeBelief>) => run(belief.id, () => api.cePatchBelief(belief.id, body));
  const beliefs = data.beliefs.filter((belief) => showRetracted || belief.status === "active");

  if (!data.subsystems.beliefs) return <p className="text-xs text-text-tertiary">{t("ce.subsystemOff")}</p>;
  return (
    <fieldset disabled={busy || Boolean(pending)} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-text-tertiary">{t("ce.beliefsHint")}</p>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-text-secondary">
            <input type="checkbox" checked={showRetracted} onChange={(event) => setShowRetracted(event.target.checked)} />{t("ce.showRetracted")}
          </label>
          <button type="button" className="vellium-button vellium-button-secondary" disabled={busy || Boolean(adding)}
            onClick={() => { setEditingId(null); setAdding({ statement: "", kind: "observed", confidence: 0.8, truth: "unknown", source: "" }); }}>{t("ce.addBelief")}</button>
        </div>
      </div>

      {adding && (
        <div className="space-y-2 rounded-lg border border-accent-border bg-bg-secondary p-3 text-xs">
          <textarea value={adding.statement} rows={2} maxLength={400} aria-label={t("ce.beliefStatement")} placeholder={t("ce.beliefPlaceholder")}
            onChange={(event) => setAdding({ ...adding, statement: event.target.value })} className="ui-field w-full px-3 py-2 text-sm" />
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={t("ce.beliefKind")} value={adding.kind} onChange={(event) => setAdding({ ...adding, kind: event.target.value as CeBeliefKind })} className="ui-field px-2 py-1 text-xs">
              {CE_BELIEF_KINDS.map((kind) => <option key={kind} value={kind}>{t(tk(`ce.beliefKind.${kind}`))}</option>)}
            </select>
            <input value={adding.source} maxLength={60} aria-label={t("ce.beliefSource")} placeholder={t("ce.beliefSource")}
              onChange={(event) => setAdding({ ...adding, source: event.target.value })} className="ui-field px-2 py-1 text-xs" />
            <select aria-label={t("ce.actualTruth")} value={adding.truth} onChange={(event) => setAdding({ ...adding, truth: event.target.value as CeBeliefTruth })} className="ui-field px-2 py-1 text-xs">
              {(["unknown", "true", "false"] as const).map((value) => <option key={value} value={value}>{t(tk(`ce.truth.${value}`))}</option>)}
            </select>
            <label className="flex items-center gap-2">{t("ce.confidence")}<input type="range" min={0.05} max={1} step={0.05} value={adding.confidence} onChange={(event) => setAdding({ ...adding, confidence: Number(event.target.value) })} /><span>{percent(adding.confidence)}</span></label>
            <div className="ml-auto flex gap-2">
              <button type="button" className="vellium-button vellium-button-ghost" onClick={() => setAdding(null)}>{t("chat.cancel")}</button>
              <button type="button" className="vellium-button vellium-button-primary" disabled={!adding.statement.trim() || pending === "new"}
                onClick={() => { void run(editingId || "new", async () => { if (editingId) await api.cePatchBelief(editingId, adding); else await api.ceCreateBelief(chatId, branchId, characterId, adding); setAdding(null); }); }}>{t("chat.save")}</button>
            </div>
          </div>
        </div>
      )}

      {beliefs.length === 0 && <p className="py-6 text-center text-xs text-text-tertiary">{t("ce.noBeliefs")}</p>}
      <ul className="max-h-[56vh] space-y-1.5 overflow-y-auto pr-1">
        {beliefs.map((belief) => (
          <li key={belief.id} className={`rounded-lg border bg-bg-primary p-2.5 ${belief.truth === "false" ? "border-warning-border" : "border-border-subtle"} ${belief.status === "retracted" ? "opacity-60" : ""}`}>
            <p className="text-xs text-text-primary">{belief.statement}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-text-tertiary">
              <span className="ui-badge">{t(tk(`ce.beliefKind.${belief.kind}`))}</span>
              {belief.truth === "false" && <span className="ui-badge is-warning">{t("ce.falseBelief")}</span>}
              {belief.status === "retracted" && <span className="ui-badge">{t("ce.retracted")}</span>}
              {belief.contradictions.length > 0 && <span className="ui-badge is-danger">{t("ce.contradicted")}</span>}
              <span>{t("ce.confidence")} {percent(belief.confidence)}</span>
              {belief.source && <span>{t("ce.from").replace("{source}", belief.source)}</span>}
              <span>{shortDate(belief.createdAt)}</span>
              <span className="ml-auto flex items-center gap-1.5">
                <button type="button" className="hover:text-text-primary" disabled={Boolean(adding)} onClick={() => { setEditingId(belief.id); setAdding({ statement: belief.statement, kind: belief.kind, confidence: belief.confidence, truth: belief.truth, source: belief.source }); }}>{t("chat.edit")}</button>
                <select aria-label={t("ce.actualTruth")} value={belief.truth} disabled={pending === belief.id}
                  onChange={(event) => { void patch(belief, { truth: event.target.value as CeBeliefTruth }); }} className="ui-field px-1 py-0.5 text-[10px]">
                  {(["unknown", "true", "false"] as const).map((value) => <option key={value} value={value}>{t(tk(`ce.truth.${value}`))}</option>)}
                </select>
                <button type="button" className="hover:text-text-primary" disabled={pending === belief.id}
                  onClick={() => { void patch(belief, { status: belief.status === "active" ? "retracted" : "active" }); }}>
                  {t(belief.status === "active" ? "ce.retract" : "ce.restore")}
                </button>
                {confirmDelete === belief.id ? (
                  <>
                    <button type="button" className="text-danger" onClick={() => { setConfirmDelete(null); void run(belief.id, () => api.ceDeleteBelief(belief.id)); }}>{t("ce.confirmDelete")}</button>
                    <button type="button" className="hover:text-text-primary" onClick={() => setConfirmDelete(null)}>{t("chat.cancel")}</button>
                  </>
                ) : <button type="button" className="hover:text-danger" onClick={() => setConfirmDelete(belief.id)}>{t("chat.delete")}</button>}
              </span>
            </div>
            {(belief.history.length > 0 || belief.contradictions.length > 0) && (
              <details className="mt-1.5">
                <summary className="cursor-pointer text-[10px] text-text-secondary">{t("ce.beliefHistory")}</summary>
                <ul className="mt-1 space-y-0.5 text-[10px] text-text-tertiary">
                  {belief.contradictions.map((note, index) => <li key={`c${index}`} className="text-danger">{t("ce.evidenceAgainst")}: {note}</li>)}
                  {belief.history.map((entry) => (
                    <li key={entry.eventId}>{entry.delta > 0 ? "+" : ""}{Math.round(entry.delta * 100)} · {entry.note || entry.statement}{entry.at ? ` · ${shortDate(entry.at)}` : ""}</li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
