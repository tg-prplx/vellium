import { useEffect, useRef } from "react";
import { useI18n } from "../../../shared/i18n";

// Owned by the welcome feature (App listens); chat only asks for its tour by name.
const TOUR_START_EVENT = "welcome-tour-start";
const AUTO_START_DELAY_MS = 700;

function startChatTour(once: boolean) {
  window.dispatchEvent(new CustomEvent(TOUR_START_EVENT, { detail: { variant: "chat", once } }));
}

/**
 * "How does this chat work?" — replays the chat tour on demand and offers it
 * once, the first time a conversation is on screen.
 */
export function ChatTourButton({ autoStart }: { autoStart: boolean }) {
  const { t } = useI18n();
  const offeredRef = useRef(false);

  useEffect(() => {
    if (!autoStart || offeredRef.current) return;
    // Let the thread and its controls finish laying out before the spotlight measures them.
    // The flag is set only when the request goes out: hydration can toggle autoStart and cancel the timer.
    const timer = window.setTimeout(() => {
      offeredRef.current = true;
      startChatTour(true);
    }, AUTO_START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [autoStart]);

  return (
    <button type="button" onClick={() => startChatTour(false)} className="chat-simple-thread-action-btn chat-tour-button"
      aria-label={t("chatTour.open")} title={t("chatTour.open")}>
      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.1 9a3 3 0 015.8 1c0 2-3 2.5-3 4.5M12 18h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </button>
  );
}
