export const NOVEL_ANNOUNCEMENT_KEY="vellium:feature-announcement:novels:v1";
export function hasSeenNovelAnnouncement(storage: Pick<Storage,"getItem">) {
  try{return storage.getItem(NOVEL_ANNOUNCEMENT_KEY)==="seen";}catch{return false;}
}
export function markNovelAnnouncementSeen(storage: Pick<Storage,"setItem">) {
  try{storage.setItem(NOVEL_ANNOUNCEMENT_KEY,"seen");}catch{/* Session dismissal still works if storage is disabled. */}
}

const THEME_ANNOUNCEMENT_KEY = "vellium:feature-announcement:themes:v1";

export function shouldAnnounceThemes(desktopSimple: boolean, storage?: Pick<Storage, "getItem">) {
  try {
    return desktopSimple && (storage ?? window.localStorage).getItem(THEME_ANNOUNCEMENT_KEY) !== "seen";
  } catch {
    return false;
  }
}

export function markThemesAnnounced(storage?: Pick<Storage, "setItem">) {
  try {
    (storage ?? window.localStorage).setItem(THEME_ANNOUNCEMENT_KEY, "seen");
  } catch { /* Storage is optional. */ }
}
