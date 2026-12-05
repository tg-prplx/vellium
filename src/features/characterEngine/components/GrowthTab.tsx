import { useI18n } from "../../../shared/i18n";
import { CE_TRAITS } from "../../../shared/types/characterEngine";
import { percent, shortDate, signedPercent, tk } from "../labels";
import type { CeTabProps } from "./tabProps";
import { EventHistory } from "./EventHistory";

/** Reflections (subjective conclusions with sources) and the optional personality-development layer. */
export function GrowthTab({ data, reload, onError }: CeTabProps) {
  const { t } = useI18n();
  const development = data.state.development;
  const locked = new Set(data.profile.lockedTraits);

  return (
    <div className="space-y-5">
      <section>
        <h4 className="mb-1 text-xs font-semibold text-text-primary">{t("ce.reflections")}</h4>
        <p className="mb-2 text-[11px] text-text-tertiary">{t("ce.reflectionsHint")}</p>
        {!data.subsystems.reflection && <p className="text-[11px] text-text-tertiary">{t("ce.subsystemOff")}</p>}
        {data.subsystems.reflection && data.reflections.length === 0 && <p className="text-[11px] text-text-tertiary">{t("ce.noReflections")}</p>}
        <ul className="space-y-1.5">
          {data.reflections.map((memory) => (
            <li key={memory.id} className="rounded-lg border border-border-subtle bg-bg-primary p-2.5">
              <p className="text-xs italic text-text-primary">{memory.content}</p>
              <div className="mt-1 flex flex-wrap gap-x-2 text-[10px] text-text-tertiary">
                <span>{t("ce.confidence")} {percent(memory.confidence)}</span>
                {memory.sourceMemoryIds.length > 0 && <span>{t("ce.basedOn").replace("{count}", String(memory.sourceMemoryIds.length))}</span>}
                {memory.status !== "active" && <span>{t(tk(`ce.memStatus.${memory.status}`))}</span>}
                <span>{shortDate(memory.createdAt)}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h4 className="mb-1 text-xs font-semibold text-text-primary">{t("ce.development")}</h4>
        <p className="mb-2 text-[11px] text-text-tertiary">{t("ce.developmentHint")}</p>
        {!data.subsystems.development && <p className="mb-2 text-[11px] text-text-tertiary">{t("ce.developmentOff")}</p>}
        <table className="w-full text-left text-[11px]">
          <thead className="text-[10px] uppercase tracking-[0.06em] text-text-tertiary">
            <tr><th className="py-1 font-medium">{t("ce.trait")}</th><th className="font-medium">{t("ce.cardValue")}</th><th className="font-medium">{t("ce.drift")}</th><th className="font-medium">{t("ce.current")}</th></tr>
          </thead>
          <tbody>
            {CE_TRAITS.map((trait) => (
              <tr key={trait} className="border-t border-border-subtle">
                <td className="py-1 text-text-secondary">{t(tk(`ce.trait.${trait}`))}{locked.has(trait) ? ` · ${t("ce.locked")}` : ""}</td>
                <td className="tabular-nums text-text-tertiary">{percent(development.base[trait])}</td>
                <td className={`tabular-nums ${development.drift[trait] ? "text-accent" : "text-text-tertiary"}`}>{development.drift[trait] ? signedPercent(development.drift[trait]) : "—"}</td>
                <td className="tabular-nums text-text-primary">{percent(development.effective[trait])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {development.notes.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-[11px] text-text-secondary">
            {development.notes.map((note) => <li key={note.eventId} className={note.reverted ? "line-through opacity-50" : ""}>{note.note}</li>)}
          </ul>
        )}
        <h5 className="mb-1.5 mt-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary">{t("ce.developmentEvents")}</h5>
        <EventHistory events={data.developmentEvents} labelPrefix="ce.trait." onChanged={reload} onError={onError} emptyText={t("ce.noEvents")} />
      </section>
    </div>
  );
}
