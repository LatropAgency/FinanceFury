/**
 * Date helpers. Storage format is YYYY-MM-DD (local calendar date, not UTC).
 * Display formatting goes through Intl with the active app locale.
 */

/** Local-timezone ISO date (YYYY-MM-DD) — the as_of/op_date storage format. */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Parse YYYY-MM-DD as a local-date midnight (avoids UTC off-by-one display). */
export function isoToDate(iso: string): Date {
  return new Date(`${iso}T00:00:00`);
}

export function formatDate(iso: string | null | undefined, localeTag: string): string {
  if (!iso) return "—";
  return isoToDate(iso).toLocaleDateString(localeTag, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatMonthDay(iso: string | null | undefined, localeTag: string): string {
  if (!iso) return "—";
  return isoToDate(iso).toLocaleDateString(localeTag, { day: "numeric", month: "short" });
}

/** ISO date `days` before today (calendar arithmetic — DST-safe). */
export function daysAgoIso(days: number, now: Date = new Date()): string {
  return todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
}

/** ISO date shifted by `days` calendar days (negative = past). DST-safe. */
export function shiftIsoDays(iso: string, days: number): string {
  const d = isoToDate(iso);
  return todayIso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
}

/** List-row label for recent dates: Today/Yesterday, else formatDate. */
export function formatSmartDate(
  iso: string | null | undefined,
  localeTag: string,
  labels: { today: string; yesterday: string },
): string {
  if (!iso) return "—";
  const today = todayIso();
  if (iso === today) return labels.today;
  if (iso === daysAgoIso(1)) return labels.yesterday;
  return formatDate(iso, localeTag);
}