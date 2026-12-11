/** Cross-screen requests. The target screen may not be mounted yet (screens
 * load lazily), so a novel request is also kept until NovelsScreen takes it. */
let pendingNovel: string | null = null;

export function requestOpenNovel(id: string) {
  pendingNovel = id;
  window.dispatchEvent(new CustomEvent("open-novel", { detail: { id } }));
  window.dispatchEvent(new CustomEvent("open-app-tab", { detail: { tabId: "novels" } }));
}
export function takePendingNovel() {
  const id = pendingNovel; pendingNovel = null; return id;
}
// An announcement can open a chat before the lazy chat workspace has loaded.
let pendingChat: string | null = null;
export function takePendingChat() {
  const id = pendingChat;
  pendingChat = null;
  return id;
}
export function requestOpenChat(chatId: string) {
  pendingChat = chatId;
  window.dispatchEvent(new CustomEvent("open-chat", { detail: { chatId } }));
  window.dispatchEvent(new CustomEvent("open-app-tab", { detail: { tabId: "chat" } }));
}
