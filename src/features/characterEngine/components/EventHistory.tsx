import { useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import type { CeEvent } from "../../../shared/types/characterEngine";
import { errorText, payloadDeltas, shortDate, signedPercent, tk } from "../labels";

/** Recent state events with their reasons; any event can be reverted and restored. */
export function EventHistory({ events, labelPrefix, onChanged, onError, emptyText, limit = 30 }: {
  events: CeEvent[];
  /** Translation prefix for payload keys, e.g. "ce.emotion." */
  labelPrefix: string;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
  emptyText: string;
  limit?: number;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState<string | null>(null);
  const rows = [...events].sort((a, b) => b.seq - a.seq).slice(0, limit);

  async function toggle(event: CeEvent) {
    if (pending) return;
    setPending(event.id);
    try {
      await api.ceRevertEvent(event.id, !event.reverted);
      await onChanged();
    } catch (err) {
      onError(errorText(err));
    } finally {
      setPending(null);
    }
  }

  if (!rows.length) return <p className="text-[11px] text-text-tertiary">{emptyText}</p>;
  return (
    <ul className="ce-event-history space-y-1">
      {rows.map((event) => {
        const deltas = payloadDeltas(event.payload);
        const manual = event.kind.startsWith("manual_");
        return (
          <li key={event.id} className={`flex items-start gap-2 rounded-md border border-border-subtle bg-bg-secondary px-2.5 py-1.5 text-[11px] ${event.reverted ? "opacity-50" : ""}`}>
            <div className="min-w-0 flex-1">
              <div className={`text-text-primary ${event.reverted ? "line-through" : ""}`}>{event.reason || t(manual ? "ce.manualEdit" : "ce.noReason")}</div>
              {deltas.length > 0 && (
                <div className="mt-0.5 flex flex-wrap gap-x-2 text-text-tertiary">
                  {deltas.map(([key, value]) => (
                    <span key={key}>{t(tk(`${labelPrefix}${key}`))} {manual ? `= ${Math.round(value * 100)}` : signedPercent(value)}</span>
                  ))}
                </div>
              )}
              <div className="mt-0.5 text-[10px] text-text-tertiary">{shortDate(event.createdAt)}</div>
            </div>
            <button type="button" disabled={pending === event.id} onClick={() => { void toggle(event); }}
              className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-text-secondary hover:bg-bg-hover disabled:opacity-50">
              {t(event.reverted ? "ce.restore" : "ce.revert")}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
