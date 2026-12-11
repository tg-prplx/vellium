import type { Locale } from "../../shared/i18n";

const formats = new Map<Locale, ReturnType<typeof createFormats>>();

function createFormats(locale: Locale) {
  return {
    sidebar: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
    tooltip: new Intl.DateTimeFormat(locale, {
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric"
    }),
    switcher: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })
  };
}

// The history and switcher unmount when closed. Keep one set per supported
// locale, including when a click arrives before the browser's first idle slot.
export function historyDates(locale: Locale) {
  const cached = formats.get(locale);
  if (cached) return cached;
  const next = createFormats(locale);
  formats.set(locale, next);
  return next;
}

export function prepareHistoryDates(locale: Locale) {
  if (formats.has(locale)) return;
  const prepare = () => {
    for (const format of Object.values(historyDates(locale))) format.format(0);
  };
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(prepare);
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(prepare, 150);
  return () => window.clearTimeout(id);
}
