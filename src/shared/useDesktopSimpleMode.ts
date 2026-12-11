import { useSyncExternalStore } from "react";

// Keep the JS interactions in sync with the desktop styles.
const desktop = "(min-width: 901px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(desktop);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function isDesktop() {
  return window.matchMedia(desktop).matches;
}

export function useDesktopSimpleMode(simpleMode: boolean) {
  return useSyncExternalStore(subscribe, isDesktop, () => false) && simpleMode;
}
