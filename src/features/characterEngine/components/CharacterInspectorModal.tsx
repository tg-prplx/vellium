import { useCallback, useEffect, useRef, useState } from "react";
import { ModalShell } from "../../../components/ModalShell";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import type { CeInspectorPayload, CeSessionOverview } from "../../../shared/types/characterEngine";
import { errorText, tk } from "../labels";
import { BeliefsTab } from "./BeliefsTab";
import { DiagnosticsTab } from "./DiagnosticsTab";
import { EmotionsTab } from "./EmotionsTab";
import { GoalsTab } from "./GoalsTab";
import { GrowthTab } from "./GrowthTab";
import { MemoryTab } from "./MemoryTab";
import { RelationshipsTab } from "./RelationshipsTab";
import { CharacterSettingsTab } from "./CharacterSettingsTab";
import type { CeTabProps } from "./tabProps";

const TABS = ["emotions", "relationships", "memory", "beliefs", "goals", "growth", "diagnostics", "settings"] as const;
export type CeInspectorTab = typeof TABS[number];


interface CharacterInspectorModalProps {
  chatId: string;
  branchId: string | null;
  characterId: string;
  overview: CeSessionOverview;
  busy: boolean;
  onSelectCharacter: (characterId: string) => void;
  onOverviewChange: (overview: CeSessionOverview) => void;
  onRefreshOverview: () => Promise<unknown>;
  onClose: () => void;
}

export function CharacterInspectorModal({
  chatId, branchId, characterId, overview, busy, onSelectCharacter, onOverviewChange, onRefreshOverview, onClose
}: CharacterInspectorModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<CeInspectorTab>("emotions");
  const [data, setData] = useState<CeInspectorPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const requestRef = useRef(0);
  const scopeRef = useRef({ chatId, branchId: branchId || overview.branchId, characterId });
  scopeRef.current = { chatId, branchId: branchId || overview.branchId, characterId };

  const reload = useCallback(async () => {
    const current = scopeRef.current;
    if (current.chatId !== chatId || current.branchId !== (branchId || overview.branchId) || current.characterId !== characterId) return;
    const token = ++requestRef.current;
    try {
      const next = await api.ceInspector(chatId, branchId || overview.branchId, characterId);
      if (token === requestRef.current) { setData(next); setError(""); }
    } catch (err) {
      if (token === requestRef.current) setError(errorText(err));
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, [chatId, branchId, characterId, overview.branchId]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    void reload();
    return () => { ++requestRef.current; };
  }, [reload]);

  // Every authoritative overview refresh follows a generation, mutation or job poll.
  useEffect(() => { void reload(); }, [overview, reload]);

  const updateData = useCallback((next: CeInspectorPayload) => {
    const current = scopeRef.current;
    if (next.chatId === current.chatId && next.branchId === current.branchId && next.characterId === current.characterId) {
      ++requestRef.current;
      setData(next);
      setError("");
      setLoading(false);
    }
  }, [chatId, branchId, characterId, overview.branchId]);

  function moveTab(current: CeInspectorTab, key: string) {
    const index = TABS.indexOf(current);
    const next = key === "ArrowRight" ? TABS[(index + 1) % TABS.length]
      : key === "ArrowLeft" ? TABS[(index + TABS.length - 1) % TABS.length]
      : key === "Home" ? TABS[0] : key === "End" ? TABS[TABS.length - 1] : null;
    if (!next) return false;
    setTab(next);
    document.getElementById(`ce-tab-${next}`)?.focus();
    return true;
  }

  const tabProps: CeTabProps | null = data && data.chatId === chatId && data.branchId === scopeRef.current.branchId && data.characterId === characterId ? {
    chatId, branchId, characterId, data, busy,
    onData: updateData,
    reload,
    onError: setError
  } : null;

  const characters = overview.characters;
  return (
    <ModalShell
      title={data?.name || characters.find((item) => item.characterId === characterId)?.name || t("ce.title")}
      eyebrow={t("ce.inspectorTitle")}
      description={data?.state.moodSummary || undefined}
      onClose={onClose}
      closeLabel={t("common.close")}
      size="xl"
      originId="character-engine"
      headerActions={characters.length > 1 ? (
        <select
          aria-label={t("ce.selectCharacter")}
          value={characterId}
          onChange={(event) => onSelectCharacter(event.target.value)}
          className="ui-field px-2 py-1 text-xs"
        >
          {characters.map((item) => <option key={item.characterId} value={item.characterId}>{item.name}</option>)}
        </select>
      ) : undefined}
      bodyClassName="ce-inspector-body"
    >
      <div className="char-editor-tabs ce-inspector-tabs" role="tablist" aria-label={t("ce.inspectorTitle")}>
        {TABS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`ce-tab-${value}`}
            aria-controls="ce-tab-panel"
            aria-selected={tab === value}
            tabIndex={tab === value ? 0 : -1}
            className={tab === value ? "is-active" : ""}
            onKeyDown={(event) => { if (moveTab(value, event.key)) event.preventDefault(); }}
            onClick={() => setTab(value)}
          >
            {t(tk(`ce.tab.${value}`))}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="mb-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger">{error}<button type="button" className="ml-2 underline" onClick={() => { void reload(); }}>{t("ce.refresh")}</button></p>}
      {loading && !data && <p className="py-8 text-center text-xs text-text-tertiary" role="status">{t("ce.loading")}</p>}

      <fieldset disabled={busy} key={`${chatId}:${branchId}:${characterId}`} id="ce-tab-panel" role="tabpanel" aria-labelledby={`ce-tab-${tab}`} className="ce-tab-panel">
        {tabProps && tab === "emotions" && <EmotionsTab {...tabProps} />}
        {tabProps && tab === "relationships" && <RelationshipsTab {...tabProps} />}
        {tabProps && tab === "memory" && <MemoryTab {...tabProps} />}
        {tabProps && tab === "beliefs" && <BeliefsTab {...tabProps} />}
        {tabProps && tab === "goals" && <GoalsTab {...tabProps} />}
        {tabProps && tab === "growth" && <GrowthTab {...tabProps} />}
        {tabProps && tab === "diagnostics" && <DiagnosticsTab {...tabProps} />}
        {tabProps && tab === "settings" && (
          <CharacterSettingsTab
            {...tabProps}
            overview={overview}
            onOverviewChange={onOverviewChange}
            onRefreshOverview={onRefreshOverview}
          />
        )}
      </fieldset>
    </ModalShell>
  );
}
