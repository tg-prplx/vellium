import { useCallback, useEffect, useRef, useState } from "react";
import { SearchField } from "../../../components/SearchField";
import { api } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import { CE_MEMORY_TYPES, type CeMemory, type CeMemoryQuery, type CeMemoryStatus, type CeMemoryType } from "../../../shared/types/characterEngine";
import { errorText, percent, shortDate, tk } from "../labels";
import type { CeTabProps } from "./tabProps";

const PAGE = 40;
const STATUSES: Array<CeMemoryQuery["status"]> = ["", "contested", "archived", "consolidated", "all"];

/** Memory inspector: search, filters, inline edit, pin, archive/restore, delete and manual add. */
export function MemoryTab({ chatId, branchId, characterId, data, busy, onError }: CeTabProps) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [type, setType] = useState<CeMemoryType | "">("");
  const [status, setStatus] = useState<CeMemoryQuery["status"]>("");
  const [pinned, setPinned] = useState(false);
  const [items, setItems] = useState<CeMemory[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ content: string; type: CeMemoryType; importance: number } | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (offset = 0) => {
    const token = ++requestRef.current;
    setLoading(true);
    try {
      const page = await api.ceMemories(chatId, branchId, characterId, { q: q.trim() || undefined, type, status, pinned, limit: PAGE, offset });
      if (token !== requestRef.current) return;
      setItems((prev) => offset === 0 ? page.items : [...prev, ...page.items]);
      setTotal(page.total);
    } catch (err) {
      if (token === requestRef.current) onError(errorText(err));
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, [chatId, branchId, characterId, q, type, status, pinned, onError]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(0); }, q ? 250 : 0);
    return () => { window.clearTimeout(timer); ++requestRef.current; };
  }, [load, q, data]);

  async function mutate(id: string, action: () => Promise<unknown>) {
    if (pending) return false;
    setPending(id);
    try {
      await action();
      await load(0);
      return true;
    } catch (err) {
      onError(errorText(err));
      return false;
    } finally {
      setPending(null);
    }
  }

  const patch = (memory: CeMemory, body: Partial<CeMemory>) => mutate(memory.id, () => api.cePatchMemory(memory.id, body));

  return (
    <fieldset disabled={busy || Boolean(pending)} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={q} onChange={setQ} placeholder={t("ce.searchMemories")} clearLabel={t("chat.cancel")} className="min-w-[200px] flex-1"
          trailing={<span className="text-[10px] text-text-tertiary">{total}</span>} />
        <select aria-label={t("ce.memoryType")} value={type} onChange={(event) => setType(event.target.value as CeMemoryType | "")} className="ui-field px-2 py-1.5 text-xs">
          <option value="">{t("ce.allTypes")}</option>
          {CE_MEMORY_TYPES.map((value) => <option key={value} value={value}>{t(tk(`ce.memType.${value}`))}</option>)}
        </select>
        <select aria-label={t("ce.memoryStatus")} value={status} onChange={(event) => setStatus(event.target.value as CeMemoryQuery["status"])} className="ui-field px-2 py-1.5 text-xs">
          {STATUSES.map((value) => <option key={value || "active"} value={value}>{t(tk(`ce.memStatus.${value || "active"}`))}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-text-secondary">
          <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} />
          {t("ce.pinnedOnly")}
        </label>
        <button type="button" className="vellium-button vellium-button-secondary" disabled={busy || Boolean(adding)}
          onClick={() => setAdding({ content: "", type: "episodic", importance: 0.7 })}>{t("ce.addMemory")}</button>
      </div>

      {adding && (
        <div className="space-y-2 rounded-lg border border-accent-border bg-bg-secondary p-3">
          <textarea value={adding.content} rows={2} maxLength={600} aria-label={t("ce.memoryContent")} placeholder={t("ce.memoryPlaceholder")}
            onChange={(event) => setAdding({ ...adding, content: event.target.value })} className="ui-field w-full px-3 py-2 text-sm" />
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select aria-label={t("ce.memoryType")} value={adding.type} onChange={(event) => setAdding({ ...adding, type: event.target.value as CeMemoryType })} className="ui-field px-2 py-1 text-xs">
              {CE_MEMORY_TYPES.map((value) => <option key={value} value={value}>{t(tk(`ce.memType.${value}`))}</option>)}
            </select>
            <label className="flex items-center gap-2 text-text-secondary">{t("ce.importance")}
              <input type="range" min={0} max={1} step={0.05} value={adding.importance} onChange={(event) => setAdding({ ...adding, importance: Number(event.target.value) })} />
              <span className="tabular-nums">{percent(adding.importance)}</span>
            </label>
            <div className="ml-auto flex gap-2">
              <button type="button" className="vellium-button vellium-button-ghost" onClick={() => setAdding(null)}>{t("chat.cancel")}</button>
              <button type="button" className="vellium-button vellium-button-primary" disabled={!adding.content.trim() || pending === "new"}
                onClick={() => { void mutate("new", async () => { await api.ceCreateMemory(chatId, branchId, characterId, adding); setAdding(null); }); }}>
                {t("chat.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {!loading && items.length === 0 && <p className="py-6 text-center text-xs text-text-tertiary">{t("ce.noMemories")}</p>}
      <ul className="ce-memory-list max-h-[52vh] space-y-1.5 overflow-y-auto pr-1">
        {items.map((memory) => (
          <li key={memory.id} className={`rounded-lg border bg-bg-primary p-2.5 ${memory.status === "contested" ? "border-warning-border" : "border-border-subtle"} ${memory.status === "archived" || memory.status === "consolidated" ? "opacity-70" : ""}`}>
            {editing?.id === memory.id ? (
              <div className="space-y-2">
                <textarea value={editing.content} rows={2} maxLength={600} aria-label={t("ce.memoryContent")}
                  onChange={(event) => setEditing({ ...editing, content: event.target.value })} className="ui-field w-full px-3 py-2 text-sm" />
                <div className="flex justify-end gap-2">
                  <button type="button" className="vellium-button vellium-button-ghost" onClick={() => setEditing(null)}>{t("chat.cancel")}</button>
                  <button type="button" className="vellium-button vellium-button-primary" disabled={!editing.content.trim() || pending === memory.id}
                    onClick={() => { void patch(memory, { content: editing.content }).then((saved) => { if (saved) setEditing(null); }); }}>{t("chat.save")}</button>
                </div>
              </div>
            ) : (
              <p className="whitespace-pre-wrap text-xs text-text-primary">{memory.content}</p>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-text-tertiary">
              <span className="ui-badge">{t(tk(`ce.memType.${memory.type}`))}</span>
              {memory.status !== "active" && <span className="ui-badge is-warning">{t(tk(`ce.memStatus.${memory.status}`))}</span>}
              {memory.origin !== "analysis" && <span className="ui-badge">{t(tk(`ce.origin.${memory.origin}`))}</span>}
              {memory.pinned && <span className="ui-badge is-accent">{t("ce.pinned")}</span>}
              <span>{t("ce.importance")} {percent(memory.importance)}</span>
              {memory.confidence < 1 && <span>{t("ce.confidence")} {percent(memory.confidence)}</span>}
              {memory.entities.length > 0 && <span className="truncate">{memory.entities.join(", ")}</span>}
              {memory.recallCount > 0 && <span>{t("ce.recalled").replace("{count}", String(memory.recallCount))}</span>}
              <span>{shortDate(memory.createdAt)}</span>
              <span className="ml-auto flex gap-1.5">
                <button type="button" className="hover:text-text-primary" disabled={pending === memory.id} onClick={() => { void patch(memory, { pinned: !memory.pinned }); }}>
                  {t(memory.pinned ? "ce.unpin" : "ce.pin")}
                </button>
                <button type="button" className="hover:text-text-primary" onClick={() => setEditing({ id: memory.id, content: memory.content })}>{t("chat.edit")}</button>
                <button type="button" className="hover:text-text-primary" disabled={pending === memory.id}
                  onClick={() => { void patch(memory, { status: memory.status === "archived" ? "active" : "archived" as CeMemoryStatus }); }}>
                  {t(memory.status === "archived" ? "ce.restore" : "ce.archive")}
                </button>
                {confirmDelete === memory.id ? (
                  <>
                    <button type="button" className="text-danger" onClick={() => { setConfirmDelete(null); void mutate(memory.id, () => api.ceDeleteMemory(memory.id)); }}>{t("ce.confirmDelete")}</button>
                    <button type="button" className="hover:text-text-primary" onClick={() => setConfirmDelete(null)}>{t("chat.cancel")}</button>
                  </>
                ) : (
                  <button type="button" className="hover:text-danger" onClick={() => setConfirmDelete(memory.id)}>{t("chat.delete")}</button>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {items.length < total && (
        <div className="flex justify-center">
          <button type="button" className="vellium-button vellium-button-ghost" disabled={loading} onClick={() => { void load(items.length); }}>{t("ce.loadMore")}</button>
        </div>
      )}
      {loading && <p className="text-center text-[11px] text-text-tertiary" role="status">{t("ce.loading")}</p>}
    </fieldset>
  );
}
