import { useLayoutEffect, useRef } from "react";
import { countWords, reasoningTail } from "../toolCallDisplay";

/**
 * Model's reasoning above the answer. Collapsed by default; while the model is
 * still thinking it shows a live peek of the latest lines instead of pushing
 * the answer down with the whole trace.
 */
export function ReasoningBlock({ text, running = false, open, onToggle, t }: {
  text: string;
  running?: boolean;
  open: boolean;
  onToggle: () => void;
  t: (key: any) => string;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const words = countWords(text);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body && running) body.scrollTop = body.scrollHeight;
  }, [text, running, open]);

  return (
    <div className={`chat-reasoning${running ? " is-running" : ""}${open ? " is-open" : ""}`}>
      <button type="button" className="chat-reasoning-trigger" onClick={onToggle} aria-expanded={open}
        title={open ? t("chat.reasoningHide") : t("chat.reasoningShow")}>
        <span className="chat-reasoning-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4 7 17m10-10 1.4-1.4M15.5 12a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0z" />
          </svg>
        </span>
        <span className="chat-reasoning-label">{running ? t("chat.reasoningRunning") : t("chat.reasoningDone")}</span>
        {words > 0 ? <span className="chat-reasoning-meta">{t("chat.reasoningWords").replace("{count}", String(words))}</span> : null}
        <svg className="chat-reasoning-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" />
        </svg>
      </button>
      {open ? (
        <div ref={bodyRef} className="chat-reasoning-body">{text}</div>
      ) : running && text ? (
        <div className="chat-reasoning-peek" aria-hidden="true">{reasoningTail(text)}</div>
      ) : null}
    </div>
  );
}
