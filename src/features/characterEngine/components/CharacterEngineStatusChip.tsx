import { useI18n } from "../../../shared/i18n";
import type { CeChatMode, CeSessionOverview } from "../../../shared/types/characterEngine";
import { engineChatStatus } from "../engineStatus";

/**
 * Composer chip: is the Character Engine running in this chat, paused or busy?
 * Shown only to people who turned the engine on in Settings; opens its card.
 */
export function CharacterEngineStatusChip({ overview, chatMode, open, onOpen }: {
  overview: CeSessionOverview | null;
  chatMode: CeChatMode;
  open?: boolean;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const status = engineChatStatus(overview, chatMode);
  if (status.kind === "hidden" || !overview) return null;

  const label = status.kind === "off" ? t("ce.chipOff")
    : status.kind === "paused" ? t("ce.chipPaused")
      : status.kind === "working" ? t("ce.chipWorking")
        : t("ce.chipOn");
  const moods = overview.characters.filter((character) => character.active && character.moodSummary)
    .map((character) => `${character.name}: ${character.moodSummary}`);
  const title = status.kind === "off" ? t("ce.chipOffHint")
    : status.kind === "paused" ? t("ce.chipPausedHint")
      : status.kind === "noModel" ? t("ce.noModel")
        : [t("ce.chipOnHint"), ...moods].join("\n");

  return (
    <button type="button" onClick={onOpen} title={title} aria-expanded={open}
      className={`chat-simple-bar-model ce-status-chip is-${status.kind}${open ? " is-active" : ""}`}>
      <span className="ce-status-chip-dot" aria-hidden="true">
        {status.kind === "working" ? (
          <svg className="animate-spin" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.4" className="opacity-25" /><path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        ) : null}
      </span>
      <span>{label}</span>
    </button>
  );
}
