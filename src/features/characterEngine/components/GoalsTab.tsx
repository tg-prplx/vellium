import { useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { CE_GOAL_KINDS, type CeGoal, type CeGoalHorizon, type CeGoalKind, type CeGoalStatus } from "../../../shared/types/characterEngine";
import { errorText, percent, tk } from "../labels";
import type { CeTabProps } from "./tabProps";
import { StateBar } from "./StateBar";

const STATUSES: CeGoalStatus[] = ["active", "completed", "abandoned", "blocked", "dormant"];
type Draft = { title: string; description: string; kind: CeGoalKind; horizon: CeGoalHorizon; priority: number; completionCriteria: string };

/** Desires, intentions, promises, hidden motives, inner conflicts and unfinished business. */
export function GoalsTab({ chatId, branchId, characterId, data, busy, reload, onError }: CeTabProps) {
  const { t } = useI18n();
  const [pending, setPending] = useState<string | null>(null);
  const [adding, setAdding] = useState<Draft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  async function run(id: string, action: () => Promise<unknown>) {
    if (pending) return;
    setPending(id);
    try { await action(); await reload(); } catch (err) { onError(errorText(err)); } finally { setPending(null); }
  }

  if (!data.subsystems.goals) return <p className="text-xs text-text-tertiary">{t("ce.subsystemOff")}</p>;
  const active = data.goals.filter((goal) => goal.status === "active" || goal.status === "blocked");
  const other = data.goals.filter((goal) => goal.status !== "active" && goal.status !== "blocked");

  const item = (goal: CeGoal) => (
    <li key={goal.id} className={`rounded-lg border border-border-subtle bg-bg-primary p-2.5 ${goal.status === "active" || goal.status === "blocked" ? "" : "opacity-70"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-text-primary">{goal.title}</p>
          {goal.description && <p className="mt-0.5 text-[11px] text-text-secondary">{goal.description}</p>}
          {goal.completionCriteria && <p className="mt-0.5 text-[10px] text-text-tertiary">{t("ce.doneWhen")}: {goal.completionCriteria}</p>}
        </div>
        <select aria-label={t("ce.goalStatus")} value={goal.status} disabled={pending === goal.id}
          onChange={(event) => { void run(goal.id, () => api.cePatchGoal(goal.id, { status: event.target.value as CeGoalStatus })); }}
          className="ui-field shrink-0 px-1.5 py-0.5 text-[10px]">
          {STATUSES.map((status) => <option key={status} value={status}>{t(tk(`ce.goalStatus.${status}`))}</option>)}
        </select>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-text-tertiary">
        <span className="ui-badge">{t(tk(`ce.goalKind.${goal.kind}`))}</span>
        <span>{t(goal.horizon === "long" ? "ce.horizonLong" : "ce.horizonShort")}</span>
        <span>{t("ce.priority")} {percent(goal.priority)}</span>
        <span className="ml-auto">
          <button type="button" className="mr-2 hover:text-text-primary" disabled={Boolean(adding)} onClick={() => { setEditingId(goal.id); setAdding({ title: goal.title, description: goal.description, kind: goal.kind, horizon: goal.horizon, priority: goal.priority, completionCriteria: goal.completionCriteria }); }}>{t("chat.edit")}</button>
          {confirmDelete === goal.id ? (
            <>
              <button type="button" className="mr-1.5 text-danger" onClick={() => { setConfirmDelete(null); void run(goal.id, () => api.ceDeleteGoal(goal.id)); }}>{t("ce.confirmDelete")}</button>
              <button type="button" className="hover:text-text-primary" onClick={() => setConfirmDelete(null)}>{t("chat.cancel")}</button>
            </>
          ) : <button type="button" className="hover:text-danger" onClick={() => setConfirmDelete(goal.id)}>{t("chat.delete")}</button>}
        </span>
      </div>
      {goal.progress > 0 && <div className="mt-1.5"><StateBar label={t("ce.progress")} value={goal.progress} tone="muted" /></div>}
      {goal.history.length > 0 && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[10px] text-text-secondary">{t("ce.goalHistory")}</summary>
          <ul className="mt-1 space-y-0.5 text-[10px] text-text-tertiary">
            {goal.history.map((entry) => <li key={entry.eventId}>{entry.status ? `${t(tk(`ce.goalStatus.${entry.status}`))} · ` : ""}{entry.note}</li>)}
          </ul>
        </details>
      )}
    </li>
  );

  return (
    <fieldset disabled={busy || Boolean(pending)} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-text-tertiary">{t("ce.goalsHint")}</p>
        <button type="button" className="vellium-button vellium-button-secondary" disabled={busy || Boolean(adding)}
          onClick={() => { setEditingId(null); setAdding({ title: "", description: "", kind: "intention", horizon: "short", priority: 0.6, completionCriteria: "" }); }}>{t("ce.addGoal")}</button>
      </div>
      {adding && (
        <div className="space-y-2 rounded-lg border border-accent-border bg-bg-secondary p-3 text-xs">
          <input value={adding.title} maxLength={200} aria-label={t("ce.goalTitle")} placeholder={t("ce.goalTitle")}
            onChange={(event) => setAdding({ ...adding, title: event.target.value })} className="ui-field w-full px-3 py-2 text-sm" />
          <textarea value={adding.description} maxLength={400} aria-label={t("ce.goalDescription")} placeholder={t("ce.goalDescription")} onChange={(event) => setAdding({ ...adding, description: event.target.value })} className="ui-field w-full px-3 py-2 text-xs" />
          <input value={adding.completionCriteria} maxLength={300} aria-label={t("ce.doneWhen")} placeholder={t("ce.doneWhen")}
            onChange={(event) => setAdding({ ...adding, completionCriteria: event.target.value })} className="ui-field w-full px-3 py-1.5 text-xs" />
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={t("ce.goalKind")} value={adding.kind} onChange={(event) => setAdding({ ...adding, kind: event.target.value as CeGoalKind })} className="ui-field px-2 py-1 text-xs">
              {CE_GOAL_KINDS.map((kind) => <option key={kind} value={kind}>{t(tk(`ce.goalKind.${kind}`))}</option>)}
            </select>
            <select aria-label={t("ce.horizon")} value={adding.horizon} onChange={(event) => setAdding({ ...adding, horizon: event.target.value as CeGoalHorizon })} className="ui-field px-2 py-1 text-xs">
              <option value="short">{t("ce.horizonShort")}</option>
              <option value="long">{t("ce.horizonLong")}</option>
            </select>
            <label className="flex items-center gap-2">{t("ce.priority")}<input type="range" min={0} max={1} step={0.05} value={adding.priority} onChange={(event) => setAdding({ ...adding, priority: Number(event.target.value) })} /><span>{percent(adding.priority)}</span></label>
            <div className="ml-auto flex gap-2">
              <button type="button" className="vellium-button vellium-button-ghost" onClick={() => setAdding(null)}>{t("chat.cancel")}</button>
              <button type="button" className="vellium-button vellium-button-primary" disabled={!adding.title.trim() || pending === "new"}
                onClick={() => { void run(editingId || "new", async () => { if (editingId) await api.cePatchGoal(editingId, adding); else await api.ceCreateGoal(chatId, branchId, characterId, adding); setAdding(null); }); }}>{t("chat.save")}</button>
            </div>
          </div>
        </div>
      )}
      {data.goals.length === 0 && <p className="py-6 text-center text-xs text-text-tertiary">{t("ce.noGoals")}</p>}
      {active.length > 0 && <ul className="space-y-1.5">{active.map(item)}</ul>}
      {other.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[11px] text-text-secondary">{t("ce.pastGoals").replace("{count}", String(other.length))}</summary>
          <ul className="mt-2 space-y-1.5">{other.map(item)}</ul>
        </details>
      )}
    </fieldset>
  );
}
