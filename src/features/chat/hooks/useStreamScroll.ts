import { useCallback, useEffect, useRef, useState, type RefObject, type MutableRefObject } from "react";

// A native smooth scroll restarts its easing on every new line. Give a running
// animation a new destination instead. No work is scheduled while at rest.
export function useStreamScroll(scroller: RefObject<HTMLDivElement>, follow: MutableRefObject<boolean>, enabled: boolean) {
  const [away, setAway] = useState(false);
  const target = useRef(0);
  const frame = useRef<number | null>(null);
  const lastTop = useRef(0);

  const cancel = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  useEffect(() => {
    if (!enabled) cancel();
    return cancel;
  }, [enabled, cancel]);

  const scrollToEnd = useCallback((smooth: boolean) => {
    const node = scroller.current;
    if (!node) return;
    follow.current = true;
    setAway(false);
    target.current = node.scrollHeight - node.clientHeight;
    if (frame.current !== null) return;
    if (!smooth || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.scrollTop = target.current;
      return;
    }
    let previous = performance.now();
    function step(now: number) {
      frame.current = null;
      if (!node || !follow.current) return;
      const distance = target.current - node.scrollTop;
      const fraction = 1 - Math.exp(-Math.max(1, now - previous) / 48);
      previous = now;
      const before = node.scrollTop;
      node.scrollTop = distance <= 2 ? target.current : before + Math.max(1, distance * fraction);
      if (node.scrollTop > before && target.current - node.scrollTop > 1) frame.current = requestAnimationFrame(step);
    }
    if (target.current > node.scrollTop + 1) frame.current = requestAnimationFrame(step);
  }, [follow, scroller]);

  // Narrower columns rewrap messages and the composer can change height.
  // Observe the viewport, not the growing transcript, so normal streaming
  // keeps its smooth scroll and reading older messages keeps its position.
  useEffect(() => {
    const node = scroller.current;
    if (!enabled || !node) return;
    const observer = new ResizeObserver(() => {
      if (follow.current && node.clientHeight) scrollToEnd(false);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, follow, scrollToEnd, scroller]);

  function pauseScroll() {
    if (!scroller.current?.scrollTop) return;
    cancel();
    follow.current = false;
    setAway(true);
  }

  function onScroll() {
    const node = scroller.current;
    if (!node) return;
    const top = node.scrollTop;
    const movingUp = top < lastTop.current;
    lastTop.current = top;
    if (movingUp) cancel();
    if (frame.current !== null) return;
    follow.current = node.scrollHeight - node.clientHeight - top < 20;
    setAway(!follow.current);
  }

  return { away, scrollToEnd, onScroll, pauseScroll };
}
