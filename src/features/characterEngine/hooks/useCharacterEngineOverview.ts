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
export function useCharacterEngineOverview(chatId: string | null, branchId: string | null, busy: boolean, historyRevision?: unknown) {
  const [overview, setOverview] = useState<CeSessionOverview | null>(null);
  const [error, setError] = useState("");
  const requestRef = useRef(0);
  const scopeRef = useRef({ chatId, branchId });
  scopeRef.current = { chatId, branchId };
  const acceptOverview = useCallback((next: CeSessionOverview) => {
    const current = scopeRef.current;
    if (next.chatId === current.chatId && (!current.branchId || next.branchId === current.branchId)) setOverview(next);
  }, []);

  const refresh = useCallback(async () => {
    if (scopeRef.current.chatId !== chatId || scopeRef.current.branchId !== branchId) return null;
    const token = ++requestRef.current;
    if (!chatId) { setOverview(null); return null; }
    try {
      const next = await api.ceOverview(chatId, branchId);
      if (token !== requestRef.current) return null;
      acceptOverview(next);
      setError("");
      return next;
    } catch (err) {
      if (token === requestRef.current) setError(errorText(err));
      return null;
    }
  }, [chatId, branchId, acceptOverview]);

  useEffect(() => {
    setOverview(null);
    setError("");
    void refresh();
    return () => { ++requestRef.current; };
  }, [refresh]);

  useEffect(() => {
    if (!busy) void refresh();
  }, [busy, historyRevision, refresh]);

  useEffect(() => {
    const changed = () => { void refresh(); };
    window.addEventListener("settings-change", changed);
    window.addEventListener("character-engine-changed", changed);
    return () => {
      window.removeEventListener("settings-change", changed);
      window.removeEventListener("character-engine-changed", changed);
    };
  }, [refresh]);

  useEffect(() => {
    if (!overview?.activeJob) return;
    const timer = window.setTimeout(() => { void refresh(); }, JOB_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [overview, refresh]);

  return { overview, setOverview: acceptOverview, error, refresh };
}

export type CharacterEngineOverviewState = ReturnType<typeof useCharacterEngineOverview>;
