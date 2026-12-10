import { useMemo } from "react";
import { CharacterPortraitCard } from "../../../components/CharacterPortraitCard";
import { resolveApiAssetUrl } from "../../../shared/api";
import { useI18n } from "../../../shared/i18n";
import type { CharacterDetail, ChatSession } from "../../../shared/types/contracts";

const MAX_VISIBLE = 6;

/** Second line in character pickers: tags, else the description; nothing rather than filler. */
export function characterMeta(character: { tags?: string[]; description?: string; personality?: string }) {
  return character.tags?.slice(0, 2).join(" · ") || character.description || character.personality || "";
}

/** Characters from the newest chats first, then the library's manual order. */
export function pickHomeCharacters(characters: CharacterDetail[], chats: ChatSession[], limit = MAX_VISIBLE) {
  const byId = new Map(characters.map((character) => [character.id, character]));
  const picked: CharacterDetail[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined) => {
    const character = id ? byId.get(id) : undefined;
    if (!character || seen.has(character.id) || picked.length >= limit) return;
    seen.add(character.id);
    picked.push(character);
  };
  for (const chat of chats) {
    add(chat.characterId);
    for (const id of chat.characterIds || []) add(id);
  }
  for (const character of characters) add(character.id);
  return picked;
}

function openLibraryTab(tabId: "characters" | "lorebooks" | "knowledge") {
  window.dispatchEvent(new CustomEvent("open-app-tab", { detail: { tabId } }));
}

/** Inline "Open" link from a chat panel to the library screen that fills it. */
export function LibraryLink({ tab }: { tab: "characters" | "lorebooks" | "knowledge" }) {
  const { t } = useI18n();
  return (
    <button type="button" className="chat-library-link" onClick={() => openLibraryTab(tab)}>
      {t("chat.openLibrarySection")} →
    </button>
  );
}

/**
 * The home screen's answer to "who do I talk to?": one click starts a chat
 * with a character instead of hunting for the picker in the sidebar.
 */
export function SimpleHomeCharacters({ characters, chats, disabled, onStart, onBrowseAll }: {
  characters: CharacterDetail[];
  chats: ChatSession[];
  disabled?: boolean;
  onStart: (characterId: string) => void;
  onBrowseAll: () => void;
}) {
  const { t } = useI18n();
  const visible = useMemo(() => pickHomeCharacters(characters, chats), [characters, chats]);

  if (characters.length === 0) {
    return (
      <section className="chat-simple-home-characters is-empty" aria-label={t("chat.homeCharactersTitle")}>
        <span className="chat-simple-home-characters-empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7zM19 3v4m2-2h-4" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="chat-simple-home-characters-title">{t("chat.homeNoCharactersTitle")}</div>
          <p>{t("chat.homeNoCharactersDesc")}</p>
        </div>
        <button type="button" className="chat-simple-home-characters-link" onClick={() => openLibraryTab("characters")}>
          {t("chat.homeOpenCharacters")}
        </button>
      </section>
    );
  }

  return (
    <section className="chat-simple-home-characters" aria-label={t("chat.homeCharactersTitle")}>
      <div className="chat-simple-home-characters-head">
        <span className="chat-simple-home-characters-title">{t("chat.homeCharactersTitle")}</span>
        {characters.length > visible.length && (
          <button type="button" className="chat-simple-home-characters-link" onClick={onBrowseAll}>
            {t("chat.homeAllCharacters").replace("{count}", String(characters.length))}
          </button>
        )}
      </div>
      <div className="chat-simple-home-characters-list">
        {visible.map((character) => (
          <CharacterPortraitCard
            key={character.id}
            size="sm"
            name={character.name}
            description={characterMeta(character)}
            imageSrc={resolveApiAssetUrl(character.avatarUrl)}
            openLabel={t("chat.homeStartWith").replace("{name}", character.name)}
            onOpen={() => onStart(character.id)}
            disabled={disabled}
          />
        ))}
      </div>
    </section>
  );
}
