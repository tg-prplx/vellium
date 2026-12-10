import type { TranslationKey } from "../../shared/i18n";

export type TourStepDefinition = {
  id: string;
  title: string;
  description: string;
  /** Selectors tried in order; the first visible match is highlighted. */
  target?: string[];
  icon: string;
  tab?: string;
  settingsCategory?: string;
  settingsSectionId?: string;
};

type Translate = (key: TranslationKey) => string;

/**
 * Walks through the controls of an open chat. Targets are the real controls,
 * so a step whose control is hidden (Pure Chat has no scene sliders, a fresh
 * chat has no messages yet) simply falls back to a centered card.
 */
export function buildChatTourSteps(t: Translate): TourStepDefinition[] {
  return [
    {
      id: "chat-composer",
      title: t("chatTour.composerTitle"),
      description: t("chatTour.composerDesc"),
      tab: "chat",
      target: ["[data-tour='chat-composer']"],
      icon: "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4-4 7-9 7a11 11 0 01-4-.75L3 19l1.2-3.2A7 7 0 013 12c0-4 4-7 9-7s9 3 9 7z"
    },
    {
      id: "chat-model",
      title: t("chatTour.modelTitle"),
      description: t("chatTour.modelDesc"),
      target: [".chat-simple-controls-model"],
      icon: "M5 6h14M8 12h8M10 18h4"
    },
    {
      id: "chat-mode",
      title: t("chatTour.modeTitle"),
      description: t("chatTour.modeDesc"),
      target: [".chat-simple-controls .chat-simple-mode-menu"],
      icon: "M9 4a3 3 0 110 6 3 3 0 010-6zm7 2a2.5 2.5 0 110 5 2.5 2.5 0 010-5zM3 20a6 6 0 0112 0m1-5a5 5 0 015 5"
    },
    {
      id: "chat-context-meter",
      title: t("chatTour.meterTitle"),
      description: t("chatTour.meterDesc"),
      target: [".chat-simple-controls .chat-context-ring", ".chat-context-trigger"],
      icon: "M12 3a9 9 0 109 9M12 3v9h9"
    },
    {
      id: "chat-context-setup",
      title: t("chatTour.contextTitle"),
      description: t("chatTour.contextDesc"),
      target: [".chat-simple-controls [aria-controls='chat-simple-inspector-sidebar']"],
      icon: "M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6"
    },
    {
      id: "chat-scene",
      title: t("chatTour.sceneTitle"),
      description: t("chatTour.sceneDesc"),
      target: [".chat-simple-controls [data-modal-trigger='scene-state']"],
      icon: "M4 7h16M7 3v8m10-8v8M5 15h14M9 12v6m6-6v6"
    },
    {
      id: "chat-messages",
      title: t("chatTour.messagesTitle"),
      description: t("chatTour.messagesDesc"),
      target: [".chat-scroll .chat-message-assistant", ".chat-scroll .chat-message"],
      icon: "M4 20h4l10.5-10.5a2.12 2.12 0 00-3-3L5 17v3zM13.5 8.5l3 3"
    },
    {
      id: "chat-branches",
      title: t("chatTour.branchesTitle"),
      description: t("chatTour.branchesDesc"),
      target: ["[data-tour='chat-branches']"],
      icon: "M6 3v6a4 4 0 004 4h8M6 9l4-4M6 9L2 5m16 4v10m0 0l-4-4m4 4l4-4"
    },
    {
      id: "chat-participants",
      title: t("chatTour.participantsTitle"),
      description: t("chatTour.participantsDesc"),
      target: [".chat-multi-bar"],
      icon: "M17 20h5v-2a3 3 0 00-5.36-1.86M17 20H7m10 0v-2a5 5 0 00-10 0v2m0 0H2v-2a3 3 0 015.36-1.86M15 7a3 3 0 11-6 0 3 3 0 016 0z"
    },
    {
      id: "chat-history",
      title: t("chatTour.historyTitle"),
      description: t("chatTour.historyDesc"),
      target: ["#chat-simple-history-sidebar"],
      icon: "M4 6h16M4 12h16M4 18h16"
    },
    {
      id: "chat-done",
      title: t("chatTour.doneTitle"),
      description: t("chatTour.doneDesc"),
      icon: "M5 13l4 4L19 7"
    }
  ];
}
