import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api";
import type { CeSessionOverview } from "../../../shared/types/characterEngine";
import { errorText } from "../labels";

const JOB_POLL_MS = 3000;

/**
 * Engine status for the open chat. Reads only (GET overview); it refreshes when
 * the chat/branch changes, after a generation finishes, and — only while a
 * background analysis is running — every few seconds until that job ends.
 */
export function useCharacterEngineOverview(chatId: string | null, branchId: string | null, busy: boolean) {
  const [overview, setOverview] = useState<CeSessionOverview | null>(null);
  const [error, setError] = useState("");
  const requestRef = useRef(0);
  const wasBusy = useRef(busy);

  const refresh = useCallback(async () => {
    const token = ++requestRef.current;
    if (!chatId) { setOverview(null); return null; }
    try {
      const next = await api.ceOverview(chatId, branchId);
      if (token !== requestRef.current) return null;
      setOverview(next);
      setError("");
      return next;
    } catch (err) {
      if (token === requestRef.current) setError(errorText(err));
      return null;
    }
  }, [chatId, branchId]);

  useEffect(() => {
    setOverview(null);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (wasBusy.current && !busy) void refresh();
    wasBusy.current = busy;
  }, [busy, refresh]);

  useEffect(() => {
    if (!overview?.activeJob) return;
    const timer = window.setTimeout(() => { void refresh(); }, JOB_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [overview, refresh]);

  return { overview, setOverview, error, refresh };
}
