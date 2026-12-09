import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../shared/api";
import type { PromptBlock } from "../../../shared/types/contracts";
import { DEFAULT_PROMPT_STACK } from "../constants";
import { normalizePromptStack } from "../utils";

export function usePromptStack() {
  const [promptStack, setPromptStack] = useState<PromptBlock[]>([...DEFAULT_PROMPT_STACK]);
  const promptStackRef = useRef<PromptBlock[]>([...DEFAULT_PROMPT_STACK]);
  const promptStackSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const orderedBlocks = useMemo(() => normalizePromptStack(promptStack), [promptStack]);

  useEffect(() => {
    promptStackRef.current = promptStack;
  }, [promptStack]);

  useEffect(() => {
    return () => {
      clearTimeout(promptStackSaveTimerRef.current);
    };
  }, []);

  const savePromptStack = useCallback(
    (newBlocks: PromptBlock[]) => {
      const normalized = normalizePromptStack(newBlocks);
      promptStackRef.current = normalized;
      setPromptStack(normalized);
      clearTimeout(promptStackSaveTimerRef.current);
      promptStackSaveTimerRef.current = setTimeout(() => {
        api.settingsUpdate({ promptStack: normalized }).then((updated) => {
          const persisted = normalizePromptStack(updated.promptStack);
          promptStackRef.current = persisted;
          setPromptStack(persisted);
        }).catch(() => {});
      }, 350);
    },
    []
  );

  const flushPromptStack = useCallback(async () => {
    if (!promptStackSaveTimerRef.current) return;
    clearTimeout(promptStackSaveTimerRef.current);
    promptStackSaveTimerRef.current = undefined;
    const normalized = normalizePromptStack(promptStackRef.current);
    const updated = await api.settingsUpdate({ promptStack: normalized });
    const persisted = normalizePromptStack(updated.promptStack);
    promptStackRef.current = persisted;
    setPromptStack(persisted);
  }, []);

  return { orderedBlocks, setPromptStack, savePromptStack, flushPromptStack };
}
