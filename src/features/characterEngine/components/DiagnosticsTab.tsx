import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import type { CeRetrievalTrace, CeRunSummary } from "../../../shared/types/characterEngine";
import { errorText, shortDate, tk } from "../labels";
import type { CeTabProps } from "./tabProps";

function Timings({ values }: { values: Record<string, number> }) {
  const entries = Object.entries(values).filter(([, ms]) => Number.isFinite(ms));
  if (!entries.length) return null;
  return <span className="text-text-tertiary">{entries.map(([key, value]) => `${key} ${Math.round(value)}${key.endsWith("Ms") ? "ms" : ""}`).join(" · ")}</span>;
}

/** Per-generation retrieval traces (what was recalled, why, at what token cost) and background runs. */
export function DiagnosticsTab({ chatId, branchId, characterId, data, onError }: CeTabProps) {
  const { t } = useI18n();
  const [traces, setTraces] = useState<CeRetrievalTrace[]>([]);
  const [runs, setRuns] = useState<CeRunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const load = useCallback(async () => {
    const token = ++request.current;
    setLoading(true);
    try {
      const [nextTraces, nextRuns] = await Promise.all([api.ceRetrievals(chatId, branchId), api.ceRuns(chatId, branchId)]);
      if (token !== request.current) return;
      setTraces(nextTraces.filter((trace) => trace.characterId === characterId));
      setRuns(nextRuns);
    } catch (err) {
      if (token === request.current) onError(errorText(err));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, [chatId, branchId, characterId, onError]);

  useEffect(() => { void load(); return () => { ++request.current; }; }, [load, data]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-text-tertiary">{t("ce.diagnosticsHint")}</p>
        <button type="button" className="vellium-button vellium-button-ghost" disabled={loading} onClick={() => { void load(); }}>{t("ce.refresh")}</button>
      </div>
      {loading && <p role="status" className="text-xs text-text-tertiary">{t("ce.loading")}</p>}

      <section>
        <h4 className="mb-2 text-xs font-semibold text-text-primary">{t("ce.retrievals")}</h4>
        {!loading && traces.length === 0 && <p className="text-[11px] text-text-tertiary">{t("ce.noRetrievals")}</p>}
        <ul className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
          {traces.map((trace, index) => (
            <li key={`${trace.messageId}-${index}`} className="rounded-lg border border-border-subtle bg-bg-primary p-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-text-primary">{shortDate(trace.createdAt)}</span>
                <span className="text-text-secondary">{t("ce.tokensUsed").replace("{used}", String(trace.usedTokens)).replace("{budget}", String(trace.budget))}</span>
                {!trace.semantic && <span className="ui-badge is-warning">{t("ce.lexicalOnly")}</span>}
                <Timings values={trace.timings} />
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-text-tertiary">
                {trace.sections.map((section) => (
                  <span key={section.key}>{t(tk(`ce.section.${section.key}`))}: {section.tokens}/{section.budget}</span>
                ))}
              </div>
              {trace.memories.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {trace.memories.map((item) => (
                    <li key={item.memoryId} className="rounded border border-border-subtle bg-bg-secondary px-2 py-1">
                      <div className="text-text-primary">{item.content}</div>
                      <div className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-text-tertiary">
                        <span>{t("ce.score")} {item.score.toFixed(2)}</span>
                        <span>{item.tokens} {t("ce.tokens")}</span>
                        {item.reasons.map((reason) => <span key={reason} className="ui-badge">{t(tk(`ce.reason.${reason}`))}</span>)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {trace.skipped.length > 0 && (
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-[10px] text-text-secondary">{t("ce.skipped").replace("{count}", String(trace.skipped.length))}</summary>
                  <ul className="mt-1 text-[10px] text-text-tertiary">
                    {Object.entries(trace.skipped.reduce<Record<string, number>>((acc, entry) => ({ ...acc, [entry.reason]: (acc[entry.reason] ?? 0) + 1 }), {}))
                      .map(([reason, count]) => <li key={reason}>{t(tk(`ce.skip.${reason}`))}: {count}</li>)}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h4 className="mb-2 text-xs font-semibold text-text-primary">{t("ce.runs")}</h4>
        {!loading && runs.length === 0 && <p className="text-[11px] text-text-tertiary">{t("ce.noRuns")}</p>}
        <table className="w-full text-left text-[11px]">
          <tbody>
            {runs.map((run) => (
              <tr key={run.id} className="border-t border-border-subtle align-top">
                <td className="py-1 pr-2 text-text-tertiary">{shortDate(run.startedAt)}</td>
                <td className="pr-2 text-text-secondary">{t(tk(`ce.job.${run.kind}`))}</td>
                <td className={`pr-2 ${run.status === "failed" ? "text-danger" : run.status === "running" ? "text-accent" : "text-text-secondary"}`}>{t(tk(`ce.runStatus.${run.status}`))}</td>
                <td className="pr-2 tabular-nums text-text-tertiary">{run.durationMs !== null ? `${Math.round(run.durationMs)}ms` : ""}</td>
                <td className="text-text-tertiary">{run.detail}{Object.keys(run.stages).length > 0 && <div><Timings values={run.stages} /></div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
