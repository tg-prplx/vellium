import type { CeChatMode, CeSessionOverview } from "../../shared/types/characterEngine";

export type EngineChatStatus =
  | { kind: "hidden" }
  | { kind: "off" }
  | { kind: "paused"; reason: Exclude<CeChatMode, "rp"> }
  | { kind: "noModel" }
  | { kind: "working" }
  | { kind: "on" };

/**
 * What the engine is doing in this chat right now. The chat mode comes from the
 * renderer so switching modes is reflected instantly, before the scene saves.
 */
export function engineChatStatus(overview: CeSessionOverview | null, chatMode: CeChatMode): EngineChatStatus {
  if (!overview || !overview.globalEnabled || chatMode === "pure_chat") return { kind: "hidden" };
  if (!overview.session.enabled) return { kind: "off" };
  if (chatMode === "light_rp" && !overview.runInLightRp) return { kind: "paused", reason: "light_rp" };
  if (!overview.modelAvailable) return { kind: "noModel" };
  if (overview.activeJob) return { kind: "working" };
  return { kind: "on" };
}
