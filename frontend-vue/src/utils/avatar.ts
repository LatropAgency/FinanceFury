/**
 * Tinted-initials avatar for tickers (phase 5). ISS has no logo source, so
 * every ticker gets a stable color from a fixed Tailwind palette — runtime
 * computed class names are impossible with Tailwind, hence the palette.
 */

/** Light/dark tone pairs, matching the badge styling used across the app. */
export const AVATAR_TONES = [
  "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
  "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300",
] as const;

/** Stable tone index — the same ticker keeps its color everywhere. */
export function avatarTone(ticker: string): number {
  let h = 0;
  for (let i = 0; i < ticker.length; i++) h = (h * 31 + ticker.charCodeAt(i)) >>> 0;
  return h % AVATAR_TONES.length;
}

/** Display initials: first two characters, uppercased. */
export function avatarInitials(ticker: string): string {
  return ticker.trim().toUpperCase().slice(0, 2);
}
