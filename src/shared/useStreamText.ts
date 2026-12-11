import { useCallback, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";

// Only pace the renderer. The original deltas still reach TTS, storage and
// tool processing immediately. A reset cancels any unpublished tail.
export function createStreamBuffer(publish: (text: string) => void) {
  let received = "";
  let published = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  let waitingSince = 0;
  let boundary = 0;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }

  function flush() {
    cancel();
    published = received.length;
    publish(received);
  }

  function update(next: SetStateAction<string>, smooth: boolean) {
    const value = typeof next === "function" ? next(received) : next;
    received = value;
    if (!value || !smooth) return flush();

    const now = performance.now();
    if (!timer) waitingSince = now;
    const pending = value.slice(published);
    // Keep an incomplete word (including Markdown delimiters) together.
    // Scripts without spaces and sentence endings can be displayed now.
    const complete = /[.!?。？！、，,;:]$|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(pending);
    boundary = value.length;
    if (!complete) {
      while (boundary > published && !/\s/.test(value[boundary - 1])) boundary--;
    }
    const ready = boundary > published && value.slice(published, boundary).trim().length > 0;
    const deadline = Math.min(now + (ready ? 22 : 74), waitingSince + 140);
    if (timer && ready && due <= deadline) return;
    cancel();
    due = deadline;
    timer = setTimeout(() => {
      timer = undefined;
      if (boundary <= published || boundary === received.length || !received.slice(published, boundary).trim()) return flush();
      published = boundary;
      publish(received.slice(0, boundary));
      update(received, true);
    }, Math.max(0, deadline - now));
  }

  return { update, flush, cancel };
}

export function useStreamText(enabled: boolean) {
  const [text, setText] = useState("");
  const stream = useMemo(() => createStreamBuffer(setText), []);
  const mode = useRef(enabled);
  const write = useCallback((value: SetStateAction<string>) => {
    stream.update(value, mode.current && window.matchMedia("(prefers-reduced-motion: no-preference)").matches);
  }, [stream]);

  useLayoutEffect(() => {
    mode.current = enabled;
    if (!enabled) stream.flush();
    return stream.cancel;
  }, [stream, enabled]);

  return [text, write] as const;
}
