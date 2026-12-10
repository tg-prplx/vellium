import { useState } from "react";
import type { FileAttachment } from "../../../shared/types/contracts";
import { formatToolArgs, isToolErrorResult, splitToolName, summarizeToolArgs } from "../toolCallDisplay";
import { ToolResultPreview, type ToolResultMediaItem } from "./ToolResultPreview";

export interface ToolCallView {
  id: string;
  name: string;
  args: string;
  result?: string;
  resultSummary?: string;
  media?: ToolResultMediaItem[];
  running?: boolean;
}

const VISIBLE_LIMIT = 4;

function StatusIcon({ state }: { state: "running" | "done" | "error" }) {
  if (state === "running") {
    return (
      <svg className="animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.2" className="opacity-25" />
        <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  }
  return state === "error" ? (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true"><path strokeLinecap="round" d="M8 8l8 8M16 8l-8 8" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  );
}

function CopyButton({ text, t }: { text: string; t: (key: any) => string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="chat-tool-call-copy" onClick={() => {
      void navigator.clipboard?.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }).catch(() => undefined);
    }}>
      {copied ? t("chat.copiedMessage") : t("chat.copyMessage")}
    </button>
  );
}

/**
 * Tool calls as a compact activity list: one line per call with its status and
 * what it was asked for; arguments and raw results open on demand. Generated
 * images stay visible without opening anything.
 */
export function ToolCallList({ calls, onPreview, t }: {
  calls: ToolCallView[];
  onPreview: (attachment: FileAttachment) => void;
  t: (key: any) => string;
}) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);
  const hidden = showAll ? 0 : Math.max(0, calls.length - VISIBLE_LIMIT);
  const visible = hidden ? calls.slice(0, VISIBLE_LIMIT) : calls;

  return (
    <div className="chat-tool-calls" role="list" aria-label={t("chat.toolCalls")}>
      {visible.map((call) => {
        const { tool, source } = splitToolName(call.name);
        const error = !call.running && isToolErrorResult(call.result);
        const state = call.running ? "running" : error ? "error" : "done";
        const open = openIds[call.id] === true;
        const summary = summarizeToolArgs(call.args);
        const media = call.media || [];
        const stateLabel = call.running ? t("chat.toolRunning") : error ? t("chat.toolFailed") : t("chat.toolDone");
        return (
          <div key={call.id} role="listitem" className={`chat-tool-call is-${state}${open ? " is-open" : ""}`}>
            <button type="button" className="chat-tool-call-trigger" aria-expanded={open}
              title={open ? t("chat.toolHideDetails") : t("chat.toolShowDetails")}
              onClick={() => setOpenIds((prev) => ({ ...prev, [call.id]: !open }))}>
              <span className="chat-tool-call-status" title={stateLabel}><StatusIcon state={state} /><span className="sr-only">{stateLabel}</span></span>
              <span className="chat-tool-call-name">{tool}</span>
              {source ? <span className="chat-tool-call-source">{source}</span> : null}
              {summary ? <span className="chat-tool-call-summary">{summary}</span> : <span className="flex-1" />}
              {state !== "done" ? <span className="chat-tool-call-state">{stateLabel}</span> : null}
              <svg className="chat-tool-call-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" />
              </svg>
            </button>
            {open ? (
              <div className="chat-tool-call-body">
                <div className="chat-tool-call-section">
                  <span>{t("chat.args")}</span>
                  <CopyButton text={formatToolArgs(call.args)} t={t} />
                </div>
                <pre className="tool-result-code is-compact">{formatToolArgs(call.args)}</pre>
                {media.length === 0 ? (
                  <>
                    <div className="chat-tool-call-section">
                      <span>{t("chat.result")}</span>
                      {call.result ? <CopyButton text={call.result} t={t} /> : null}
                    </div>
                    {call.running && !call.result
                      ? <div className="chat-tool-call-waiting">{t("chat.toolWaiting")}</div>
                      : <ToolResultPreview result={call.result || ""} onPreview={onPreview} t={t} />}
                  </>
                ) : null}
              </div>
            ) : null}
            {media.length > 0 ? (
              <div className="chat-tool-call-media">
                <ToolResultPreview result={call.result || ""} summary={call.resultSummary} media={media} onPreview={onPreview} t={t} />
              </div>
            ) : null}
          </div>
        );
      })}
      {hidden > 0 ? (
        <button type="button" className="chat-tool-calls-more" onClick={() => setShowAll(true)}>
          {t("chat.toolShowMore").replace("{count}", String(hidden))}
        </button>
      ) : null}
    </div>
  );
}
