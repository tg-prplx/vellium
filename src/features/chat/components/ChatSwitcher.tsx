import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AvatarBadge } from "../../../components/AvatarBadge";
import { ModalShell } from "../../../components/ModalShell";
import { EmptyState } from "../../../components/Panels";
import { resolveApiAssetUrl } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import type { CharacterDetail, ChatSession } from "../../../shared/types/contracts";
import { useExitPresence } from "../../../shared/useExitPresence";
import { historyDates } from "../historyDates";
import { filterChatsByQuery } from "../derived";

export const switcherShortcut = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘K" : "Ctrl K";

export function useChatSwitcher(enabled: boolean) {
  const [open, setOpen] = useState(false);
  const present = useExitPresence(open, enabled);
  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey
        || !(event.metaKey || event.ctrlKey) || event.code !== "KeyK") return;
      if (document.querySelector('[aria-modal="true"], .app-nav-group.is-open, .chat-simple-layout details[open], .chat-simple-model-popover:not([aria-hidden])')) return;
      event.preventDefault();
      if (!event.repeat) setOpen(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
  return { open, present: enabled && present, setOpen };
}

const PAGE_SIZE = 40;

export function ChatSwitcher({ open, chats, characters, activeId, onSelect, onClose }: {
  open: boolean;
  chats: ChatSession[];
  characters: CharacterDetail[];
  activeId?: string;
  onSelect: (chat: ChatSession) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useMemo(() => filterChatsByQuery(chats, query, characters), [chats, characters, query]);
  const byId = useMemo(() => new Map(characters.map(item => [item.id, item])), [characters]);
  const date = historyDates(locale).switcher;
  const index = Math.min(cursor, results.length - 1);
  const optionId = index < 0 ? undefined : `${listId}-${index}`;

  useLayoutEffect(() => {
    if (optionId) document.getElementById(optionId)?.scrollIntoView({ block: "nearest" });
  }, [optionId, query]);

  function search(value: string) {
    setQuery(value);
    setCursor(0);
    setLimit(PAGE_SIZE);
  }

  return (
    <ModalShell title={t("chat.switchChat")} closeLabel={t("common.close")} onClose={onClose}
      originId="chat-search" size="sm" layerClassName={open ? "" : "is-dismissing"}
      surfaceClassName="chat-switcher" bodyClassName="chat-search-modal-body"
      footer={<div className="settings-command-footer">
        <span><kbd>↑</kbd><kbd>↓</kbd>{t("settings.commandPaletteMove")}</span>
        <span><kbd>↵</kbd>{t("settings.commandPaletteOpen")}</span>
        <span><kbd>Esc</kbd>{t("settings.commandPaletteClose")}</span>
      </div>}>
      <div className="chat-search-modal-field">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" /><path strokeLinecap="round" d="m16 16 5 5" />
        </svg>
        <input ref={inputRef} data-modal-autofocus className="chat-search-modal-input"
          role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={optionId}
          aria-label={t("chat.searchByName")} placeholder={t("chat.searchByName")} autoComplete="off"
          value={query} onChange={event => search(event.target.value)}
          onKeyDown={event => {
            if (!open || event.nativeEvent.isComposing || index < 0) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (!event.repeat) onSelect(results[index]);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const next = Math.max(0, Math.min(results.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
              if (next >= limit) setLimit(limit + PAGE_SIZE);
              setCursor(next);
            }
          }} />
        <span className="chat-match-count" role="status">{results.length}</span>
        {query && <button type="button" onClick={() => { search(""); inputRef.current?.focus(); }} aria-label={t("chat.clearSearch")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>}
      </div>
      <div className="chat-search-modal-results" role="listbox" aria-label={t("chat.title")} id={listId}
        onScroll={event => {
          const list = event.currentTarget;
          if (limit < results.length && list.scrollTop + list.clientHeight >= list.scrollHeight - 80) setLimit(limit + PAGE_SIZE);
        }}>
        {results.slice(0, limit).map((chat, i) => {
          const ids = chat.characterIds?.length ? chat.characterIds : chat.characterId ? [chat.characterId] : [];
          const primary = byId.get(ids[0]);
          const names = ids.map(id => byId.get(id)?.name).filter(Boolean).join(", ");
          return (
            <button type="button" role="option" aria-selected={i === index} aria-current={chat.id === activeId || undefined}
              aria-setsize={results.length} aria-posinset={i + 1} tabIndex={-1} key={chat.id} id={`${listId}-${i}`}
              className={`chat-search-result${index === i ? " is-active" : ""}`}
              onClick={() => { if (open) onSelect(chat); }}>
              <AvatarBadge name={primary?.name || chat.title} src={resolveApiAssetUrl(primary?.avatarUrl)}
                className="h-9 w-9 shrink-0 rounded-full" fallbackClassName="bg-accent-subtle text-xs font-semibold text-accent" />
              <span className="min-w-0 flex-1 text-left">
                <span className="chat-search-result-title">{chat.title}</span>
                <span className="chat-search-result-meta">{names && names + " · "}{date.format(new Date(chat.createdAt))}</span>
              </span>
              {chat.id === activeId && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="m5 12 4 4 10-10" />
              </svg>}
            </button>
          );
        })}
      </div>
      {!results.length && <EmptyState title={t(query ? "chat.noSearchResults" : "chat.noChatYet")}
        description={t(query ? "chat.noSearchResultsDesc" : "chat.noChatDesc")} />}
    </ModalShell>
  );
}
