import { api } from "./api";
import { requestOpenChat } from "./appNavigation";
import { notifyDataCatalogChanged } from "./dataCatalog";
import type { DesktopTheme } from "./types/appearance";

// Exact serialized v1.0 card installed by this theme, including its extension.
// A saved edit, even to a single field, opts that card out of replacement.
const originalSouleHash = "c0dcb34eca476025e0032a7470942c03aca53f59b87d6ef21e375b4e90dd0a09";

async function femmeSouleChat() {
  const [{ default: card }, characters, chats] = await Promise.all([
    import("../assets/themes/femme-soule.json"), api.characterList(), api.chatList()
  ]);
  // The marker survives renames. Also recognize an unmodified manual import of this card.
  let character = characters.find(item => item.extensions?.vellium_theme === "femme-soule")
    ?? characters.find(item => item.name === card.data.name && item.description === card.data.description
      && item.greeting === card.data.first_mes);
  if (!character || (character.extensions?.vellium_theme === "femme-soule" && character.characterVersion === "1.0")) {
    const rawJson = JSON.stringify({
      ...card,
      data: { ...card.data, extensions: { ...card.data.extensions, vellium_theme: "femme-soule" } }
    });
    character = await api.characterImportV2(rawJson, character && { id: character.id, sha256: originalSouleHash });
    if (character.lorebookId) notifyDataCatalogChanged("lorebooks");
  }

  const { id, name } = character;
  const existing = chats.find(chat => chat.characterIds?.length
    ? chat.characterIds.length === 1 && chat.characterIds[0] === id
    : chat.characterId === id);
  return existing ?? api.chatCreate(name, id);
}

async function openOrCreateFemmeSoule() {
  // Two browser tabs can share a profile and apply the update at the same time.
  return window.navigator?.locks
    ? window.navigator.locks.request("vellium:femme-soule", femmeSouleChat)
    : femmeSouleChat();
}

async function applyTheme(theme: DesktopTheme) {
  const chat = theme === "femme-soule" ? await openOrCreateFemmeSoule() : null;
  const settings = await api.settingsUpdate({ desktopSimpleTheme: theme });
  window.dispatchEvent(new CustomEvent("settings-change", { detail: settings }));
  if (chat) requestOpenChat(chat.id);
}

// The announcement, banner and theme picker all share one activation.
let pending: Promise<void> | null = null;
export function applyDesktopTheme(theme: DesktopTheme) {
  return pending ??= applyTheme(theme).finally(() => { pending = null; });
}
