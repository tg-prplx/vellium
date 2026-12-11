import { useLayoutEffect, useMemo, useRef, type MouseEventHandler, type MutableRefObject } from "react";
import type { AppSettings } from "../../../shared/types/contracts";
import { renderContentWithFallback } from "../utils";
import { nextRevealRuns, REVEAL_MS, type RevealRun } from "../streamReveal";

// Reserve each word's final width. The glyphs unfold from their baseline
// without animating line height, letter spacing or neighboring words.
const unfold: Keyframe[] = [
  { opacity: 0, transform: "translateY(.14em) scale(.74, .14) skewX(-8deg)", easing: "cubic-bezier(.21,.6,.35,1)" },
  { opacity: 1, transform: "translateY(-.025em) scale(.988, 1.055) skewX(1deg)", offset: .56, easing: "cubic-bezier(.25,.65,.32,1)" },
  { opacity: 1, transform: "none" }
];

function revealTail(root: HTMLElement, length: number, runs: RevealRun[]) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.lastChild() as Text | null;
  let end = length;
  let i = runs.length - 1;
  while (node && i >= 0) {
    const start = end - node.length;
    const previous = walker.previousNode() as Text | null;
    while (i >= 0 && runs[i].end > start) {
      const run = runs[i];
      const from = Math.max(0, run.start - start);
      const to = Math.min(node.length, run.end - start);
      // Never introduce new break opportunities inside links, code, long
      // strings or words split across Markdown nodes.
      if (from < to && from + start === run.start && to + start === run.end && to - from <= 36
        && !node.parentElement?.closest("pre, code, a, kbd, table")) {
        if (to < node.length) node.splitText(to);
        const part = from ? node.splitText(from) : node;
        const span = document.createElement("span");
        part.replaceWith(span);
        span.append(part);
        span.className = "chat-stream-word";
        const motion = span.animate(unfold, { duration: REVEAL_MS, fill: "backwards" });
        // React may replace the Markdown tree for every update. Pin all
        // replacement animations to the very same document timeline.
        motion.startTime = run.time;
        motion.onfinish = () => { if (span.isConnected) span.replaceWith(part); };
      }
      if (run.start < start) break;
      i--;
    }
    node = previous;
    end = start;
  }
}

export interface RevealState {
  text: string;
  runs: RevealRun[];
}

export function MessageBody({ className = "prose-chat", content, character, user, security, onClick, reveal, live }: {
  content: string;
  character?: string;
  className?: string;
  user?: string;
  security?: AppSettings["security"];
  onClick?: MouseEventHandler<HTMLDivElement>;
  reveal?: MutableRefObject<RevealState | null>;
  live?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastMarkup = useRef<string | null>(null);
  // Keep the entire history out of the streaming Markdown parser's hot path.
  const markup = useMemo(() => ({
    __html: renderContentWithFallback(content, character, user, security)
  }), [content, character, user, security]);

  useLayoutEffect(() => {
    const root = ref.current;
    // A trailing newline can yield the same HTML. React keeps the existing
    // nodes in that case, so wrapping them again would nest two animations.
    if (!root || !reveal || lastMarkup.current === markup.__html || (!live && !reveal.current)) return;
    lastMarkup.current = markup.__html;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden || !root.animate) return;
    const text = root.textContent || "";
    const visible = text.trimEnd();
    const now = Number(document.timeline.currentTime ?? performance.now());
    const last = reveal.current;
    // The final message replaces the live DOM. Finish any ongoing motion at
    // its original speed, but don't replay an older answer after cancellation.
    if (!live && last && !visible.startsWith(last.text)) return;
    const runs = nextRevealRuns(last?.runs || [], last?.text || "", visible, now);
    if (live) reveal.current = { text: visible, runs };
    if (runs.length) revealTail(root, text.length, runs);
  }, [markup, live, reveal]);

  return <div ref={ref} className={className} dangerouslySetInnerHTML={markup} onClick={onClick} />;
}
