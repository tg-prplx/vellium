import { useMemo, useRef, useState } from "react";
import { AvatarBadge } from "../../../components/AvatarBadge";
import { Button } from "../../../components/Button";
import { CharacterPortraitCard } from "../../../components/CharacterPortraitCard";
import { EmptyState, Notice } from "../../../components/Panels";
import { SearchField } from "../../../components/SearchField";
import { api } from "../../../shared/api";
import { requestOpenChat } from "../../../shared/appNavigation";
import { useI18n } from "../../../shared/i18n";
import type { CharacterDetail } from "../../../shared/types/contracts";

type GalleryView = "cards" | "compact";
const VIEW_STORAGE_KEY = "vellium:characters-view";
const MAX_TAG_FILTERS = 8;

function readView(): GalleryView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === "compact" ? "compact" : "cards";
  } catch {
    return "cards";
  }
}

/** Most used tags first; ties keep alphabetical order so the row does not jump. */
export function topCharacterTags(characters: CharacterDetail[], limit = MAX_TAG_FILTERS) {
  const counts = new Map<string, number>();
  for (const character of characters) {
    for (const tag of new Set(character.tags.map((item) => item.trim()).filter(Boolean))) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tag]) => tag);
}

const chatIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M8.5 18.5H7a3 3 0 01-3-3v-7a3 3 0 013-3h10a3 3 0 013 3v7a3 3 0 01-3 3h-4l-3.5 2.5v-2.5z" />
  </svg>
);

/**
 * Characters home when nothing is open: the whole library as portrait cards,
 * one click to chat, one click to edit. A compact view keeps long libraries scannable.
 */
export function CharacterGallery({ characters, visibleCharacters, query, onQueryChange, avatarSrc, onSelect, onCreate, onImport }: {
  characters: CharacterDetail[];
  /** Characters left after the search query. */
  visibleCharacters: CharacterDetail[];
  query: string;
  onQueryChange: (value: string) => void;
  avatarSrc: (url: string | null, id?: string) => string | null;
  onSelect: (character: CharacterDetail) => void;
  onCreate: () => void;
  onImport: () => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<GalleryView>(readView);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const startingRef = useRef(false);

  const tags = useMemo(() => topCharacterTags(characters), [characters]);
  const tag = activeTag && tags.includes(activeTag) ? activeTag : null;
  const shown = tag ? visibleCharacters.filter((character) => character.tags.some((item) => item.trim() === tag)) : visibleCharacters;

  function changeView(next: GalleryView) {
    setView(next);
    try { window.localStorage.setItem(VIEW_STORAGE_KEY, next); } catch { /* preference only */ }
  }

  async function startChat(character: CharacterDetail) {
    if (startingRef.current) return;
    startingRef.current = true;
    setStartingId(character.id);
    setError("");
    try {
      const chat = await api.chatCreate(character.name || t("chars.unnamed"), character.id);
      requestOpenChat(chat.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      startingRef.current = false;
      setStartingId(null);
    }
  }

  const chatButton = (character: CharacterDetail, compact = false) => (
    <button
      type="button"
      className={compact ? "character-card-chat" : "portrait-card-chat"}
      onClick={() => { void startChat(character); }}
      disabled={startingId !== null}
      aria-label={t("chars.startChatWith").replace("{name}", character.name || t("chars.unnamed"))}
      title={t("chars.startChatWith").replace("{name}", character.name || t("chars.unnamed"))}
    >
      {chatIcon}
      {compact ? null : <span>{startingId === character.id ? t("chat.loading") : t("chars.chatAction")}</span>}
    </button>
  );

  return (
    <div className="character-gallery">
      <div className="character-gallery-header">
        <div className="min-w-0">
          <h2>{t("chars.galleryTitle")} <span className="character-gallery-count">{characters.length}</span></h2>
          <p>{t("chars.galleryHintCards")}</p>
        </div>
        <div className="character-gallery-toolbar">
          <SearchField
            value={query}
            onChange={onQueryChange}
            placeholder={t("chars.searchCharacters")}
            clearLabel={t("chat.cancel")}
            trailing={query ? `${visibleCharacters.length}/${characters.length}` : undefined}
            className="character-gallery-search"
          />
          <div className="character-gallery-view" role="group" aria-label={t("chars.viewLabel")}>
            <button type="button" aria-pressed={view === "cards"} className={view === "cards" ? "is-active" : ""} onClick={() => changeView("cards")} title={t("chars.viewCards")} aria-label={t("chars.viewCards")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><rect x="4" y="4" width="7" height="9" rx="1.5" /><rect x="13" y="4" width="7" height="9" rx="1.5" /><rect x="4" y="15" width="7" height="5" rx="1.5" /><rect x="13" y="15" width="7" height="5" rx="1.5" /></svg>
            </button>
            <button type="button" aria-pressed={view === "compact"} className={view === "compact" ? "is-active" : ""} onClick={() => changeView("compact")} title={t("chars.viewCompact")} aria-label={t("chars.viewCompact")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
          </div>
          <Button onClick={onImport}>{t("chars.import")}</Button>
          <Button variant="primary" onClick={onCreate}>+ {t("chat.new")}</Button>
        </div>
      </div>

      {tags.length > 1 ? (
        <div className="character-gallery-tags" role="group" aria-label={t("chars.filterByTag")}>
          <button type="button" aria-pressed={!tag} className={!tag ? "is-active" : ""} onClick={() => setActiveTag(null)}>{t("chars.allTags")}</button>
          {tags.map((item) => (
            <button key={item} type="button" aria-pressed={tag === item} className={tag === item ? "is-active" : ""} onClick={() => setActiveTag(tag === item ? null : item)}>{item}</button>
          ))}
        </div>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {shown.length === 0 ? (
        <EmptyState title={t("chars.noSearchResults")} description={t("chars.noSearchResultsDesc")} />
      ) : view === "cards" ? (
        <div className="character-gallery-grid is-cards">
          {!query && !tag ? (
            <button type="button" className="portrait-card-create" onClick={onCreate}>
              <span aria-hidden="true">+</span>
              <strong>{t("chars.createCharacterCta")}</strong>
              <small>{t("chars.createTileHint")}</small>
            </button>
          ) : null}
          {shown.map((character) => (
            <CharacterPortraitCard
              key={character.id}
              name={character.name || t("chars.unnamed")}
              description={character.description}
              tags={character.tags}
              imageSrc={avatarSrc(character.avatarUrl, character.id)}
              openLabel={t("chars.editCharacter").replace("{name}", character.name || t("chars.unnamed"))}
              onOpen={() => onSelect(character)}
              actions={chatButton(character)}
            />
          ))}
        </div>
      ) : (
        <div className="character-gallery-grid">
          {shown.map((character) => (
            <div key={character.id} className="character-card-wrap">
              <button type="button" className="character-card" onClick={() => onSelect(character)}>
                <AvatarBadge name={character.name} src={avatarSrc(character.avatarUrl, character.id)} className="character-card-avatar" />
                <span className="character-card-body">
                  <strong>{character.name || t("chars.unnamed")}</strong>
                  {character.description ? <span className="character-card-description">{character.description}</span> : null}
                  {character.tags.length ? (
                    <span className="character-card-tags">
                      {character.tags.slice(0, 3).map((item) => <span key={item}>{item}</span>)}
                    </span>
                  ) : null}
                </span>
              </button>
              {chatButton(character, true)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
