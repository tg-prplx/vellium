import { useLayoutEffect, type FocusEvent, type KeyboardEvent, type RefObject } from "react";

export function menuFocusIndex(key: string, current: number, count: number) {
  if (!count) return null;
  switch (key) {
    case "Home": return 0;
    case "End": return count - 1;
    case "ArrowDown": return (current + 1) % count;
    case "ArrowUp": return current <= 0 ? count - 1 : current - 1;
    default: return null;
  }
}

export function useWorkspaceNavigation(
  navRef: RefObject<HTMLElement>,
  enabled: boolean,
  activeTab: string,
  setOpenGroup: (group: string | null) => void
) {
  // The pill follows the actual label width, including locale and font changes.
  useLayoutEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>(".app-tab-button.is-active");
    if (!enabled || !nav || !active) return;
    const update = () => {
      const group = active.offsetParent as HTMLElement | null;
      const width = active.offsetWidth;
      if (!group || !width) return;
      const x = group.offsetLeft + active.offsetLeft;
      nav.style.setProperty("--tab-x", x + "px");
      nav.style.setProperty("--tab-width", String(width));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    observer.observe(active);
    return () => observer.disconnect();
  }, [enabled, activeTab, navRef]);

  // Keep the previous coordinates through tab changes so CSS can interpolate them.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!enabled || !nav) return;
    return () => {
      nav.style.removeProperty("--tab-x");
      nav.style.removeProperty("--tab-width");
    };
  }, [enabled, navRef]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const group = (event.target as HTMLElement).closest<HTMLElement>(".app-nav-group");
    const trigger = group?.querySelector<HTMLButtonElement>(".app-nav-trigger");
    if (!group?.dataset.group || !trigger) return;
    const items = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const open = group.classList.contains("is-open");
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpenGroup(null);
      trigger.focus();
      return;
    }
    const key = !open && (event.key === "Enter" || event.key === " ") ? "ArrowDown" : event.key;
    const next = menuFocusIndex(key, items.indexOf(event.target as HTMLButtonElement), items.length);
    if (next === null) return;
    event.preventDefault();
    if (open) {
      items[next].focus();
      return;
    }
    setOpenGroup(group.dataset.group);
    // React commits the open state before the next paint.
    requestAnimationFrame(() => {
      if (group.isConnected && group.classList.contains("is-open")) items[next]?.focus();
    });
  }

  return enabled ? {
    onKeyDown: handleKeyDown,
    onBlur: (event: FocusEvent<HTMLElement>) => {
      const group = event.target.closest(".app-nav-group");
      if (event.relatedTarget && !group?.contains(event.relatedTarget)) setOpenGroup(null);
    }
  } : {};
}
