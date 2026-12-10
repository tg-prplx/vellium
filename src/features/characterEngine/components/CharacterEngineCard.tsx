import { useState } from "react";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { ToggleSwitch } from "../../../components/FormControls";
import type { CeChatMode, CeMode } from "../../../shared/types/characterEngine";
import { engineChatStatus } from "../engineStatus";
import type { CharacterEngineOverviewState } from "../hooks/useCharacterEngineOverview";
import { errorText } from "../labels";
import { CharacterInspectorModal } from "./CharacterInspectorModal";

interface CharacterEngineCardProps {
  chatId: string | null;
  branchId: string | null;
  /** A reply is streaming or a background chat task runs. */
  busy: boolean;
  /** Shared with the composer status chip, so both read one overview request. */
  engine: CharacterEngineOverviewState;
  chatMode: CeChatMode;
  hidden?: boolean;
}

/**
 * Chat inspector card: per-chat switch, mode, a mood line per character and the
 * entry to the full inspector. Renders nothing while the engine is off globally.
 */
export function CharacterEngineCard({ chatId, branchId, busy, engine, chatMode, hidden = false }: CharacterEngineCardProps) {
  const { t } = useI18n();
  const { overview, setOverview, error, refresh } = engine;
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [inspecting, setInspecting] = useState<string | null>(null);

  if (!chatId) return null;
  if (!overview) return error ? <p role="alert" className="text-xs text-danger">{error}<button type="button" className="ml-2 underline" onClick={() => { void refresh(); }}>{t("ce.refresh")}</button></p> : null;
  if (!overview.globalEnabled) return null;
  const session = overview.session;

  const status = engineChatStatus(overview, chatMode);

  async function patchSession(patch: { enabled?: boolean; mode?: CeMode | null; lightRp?: boolean | null }) {
    if (!chatId || saving) return;
    setSaving(true);
    setActionError("");
    try {
      setOverview(await api.cePatchSession(chatId, branchId, patch));
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  const job = overview.activeJob;
  return (
    <div id="chat-character-engine-card" hidden={hidden} className="chat-inspector-section ce-card rounded-lg border border-border-subtle bg-bg-primary p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-text-primary">{t("ce.title")}</div>
          <div className="mt-0.5 text-[11px] text-text-tertiary">{t("ce.cardHint")}</div>
        </div>
        <ToggleSwitch
          ariaLabel={t("ce.enableForChat")}
          checked={session.enabled}
          disabled={saving}
          onChange={(event) => { void patchSession({ enabled: event.target.checked }); }}
        />
      </div>

      {session.enabled && chatMode === "light_rp" && (
        <div className={`ce-card-mode-note mt-3 ${status.kind === "paused" ? "is-paused" : ""}`} role="status">
          <p>{status.kind === "paused" ? t("ce.lightRpPaused") : t("ce.lightRpRunning")}</p>
          <label className="mt-2 flex items-center justify-between gap-3">
            <span className="text-[11px] text-text-secondary">{t("ce.lightRpForChat")}</span>
            <ToggleSwitch ariaLabel={t("ce.lightRpForChat")} checked={overview.runInLightRp} disabled={saving}
              onChange={(event) => { void patchSession({ lightRp: event.target.checked }); }} />
          </label>
        </div>
      )}

      {session.enabled && (
        <div className="mt-3 space-y-2">
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-[0.08em] text-text-tertiary">{t("ce.mode")}</span>
            <select
              value={session.mode ?? ""}
              disabled={saving}
              onChange={(event) => { void patchSession({ mode: (event.target.value || null) as CeMode | null }); }}
              className="chat-inspector-select w-full rounded-lg border border-border bg-bg-secondary px-3 py-1.5 text-xs text-text-primary"
            >
              <option value="">{t("ce.modeInherit").replace("{mode}", t(`ce.mode.${overview.mode}` as "ce.mode.balanced"))}</option>
              <option value="lightweight">{t("ce.mode.lightweight")}</option>
              <option value="balanced">{t("ce.mode.balanced")}</option>
              <option value="advanced">{t("ce.mode.advanced")}</option>
            </select>
          </label>

          {chatMode === "pure_chat" && <p className="text-[11px] text-text-tertiary">{t("ce.pureChatInactive")}</p>}
          {!overview.modelAvailable && <p role="alert" className="text-[11px] text-warning">{t("ce.noModel")}</p>}
          {job && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-text-secondary" role="status">
              <span>{t(`ce.job.${job.kind}` as "ce.job.analysis")}…</span>
              <button type="button" className="text-[11px] text-text-tertiary hover:text-text-primary"
                onClick={() => { void api.ceCancel(chatId, branchId).then(() => refresh()).catch((err) => setActionError(errorText(err))); }}>
                {t("ce.cancel")}
              </button>
            </div>
          )}
          {!job && overview.pendingMessages > 0 && (
            <p className="text-[11px] text-text-tertiary">{t("ce.pending").replace("{count}", String(overview.pendingMessages))}</p>
          )}

          <ul className="space-y-1.5">
            {overview.characters.map((character) => (
              <li key={character.characterId} className="rounded-md border border-border-subtle bg-bg-secondary px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-medium text-text-primary">{character.name}</span>
                  <button
                    type="button"
                    data-modal-trigger="character-engine"
                    onClick={() => setInspecting(character.characterId)}
                    className="shrink-0 rounded-md border border-border px-2 py-0.5 text-[10px] text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                  >
                    {t("ce.inspect")}
                  </button>
                </div>
                {character.active ? (
                  <>
                    {character.moodSummary && <p className="mt-1 line-clamp-2 text-[11px] text-text-secondary">{character.moodSummary}</p>}
                    <p className="mt-1 text-[10px] text-text-tertiary">
                      {t("ce.counts")
                        .replace("{memories}", String(character.memoryCount))
                        .replace("{beliefs}", String(character.beliefCount))
                        .replace("{goals}", String(character.activeGoalCount))}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-[11px] text-text-tertiary">{t("ce.characterOff")}</p>
                )}
              </li>
            ))}
          </ul>
          {overview.characters.length === 0 && <p className="text-[11px] text-text-tertiary">{t("ce.noCharacters")}</p>}
        </div>
      )}

      {(error || actionError) && <p role="alert" className="mt-2 text-[11px] text-danger">{actionError || error}</p>}

      {inspecting && (
        <CharacterInspectorModal
          chatId={chatId}
          branchId={branchId}
          characterId={inspecting}
          overview={overview}
          busy={busy}
          onSelectCharacter={setInspecting}
          onOverviewChange={setOverview}
          onRefreshOverview={refresh}
          onClose={() => { setInspecting(null); void refresh(); }}
        />
      )}
    </div>
  );
}
