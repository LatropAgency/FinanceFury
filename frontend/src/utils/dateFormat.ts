const DISPLAY_LOCALE_CACHE_KEY = "capital_display_date_locale";

const readBrowserLocale = (): string => {
  if (typeof navigator === "undefined") {
    return "en-US";
  }
  return navigator.language || "en-US";
};

export const getDisplayDateLocale = (): string => {
  if (typeof window === "undefined") {
    return "en-US";
  }
  const cached = window.sessionStorage.getItem(DISPLAY_LOCALE_CACHE_KEY);
  if (cached) {
    return cached;
  }
  const locale = readBrowserLocale();
  window.sessionStorage.setItem(DISPLAY_LOCALE_CACHE_KEY, locale);
  return locale;
};

export const parseIsoDate = (dateStr: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const date = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Human-readable date with explicit month name (internal storage stays ISO). */
export const formatDisplayDate = (dateStr: string | null | undefined): string => {
  if (!dateStr) {
    return "Select date";
  }
  const date = parseIsoDate(dateStr);
  if (!date) {
    return dateStr;
  }
  return date.toLocaleDateString(getDisplayDateLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

export const formatDisplayDateRange = (from: string | null | undefined, to: string | null | undefined): string => {
  if (!from && !to) {
    return "Select range";
  }
  if (from && !to) {
    return `${formatDisplayDate(from)} → …`;
  }
  if (!from && to) {
    return `… → ${formatDisplayDate(to)}`;
  }
  return `${formatDisplayDate(from)} → ${formatDisplayDate(to)}`;
};

export const dateFormatHint = "Dates use an explicit month name (e.g. Dec 5, 2026). Values are stored as YYYY-MM-DD.";