/**
 * Historical price backfill — fills the capital-history window
 * [firstEventDate, today] with dated price rows. Pure plan/build functions
 * live here; the store (stores/prices.ts) orchestrates fetching and
 * persistence.
 *
 * Why: the quote engine writes a single row dated `today`, so capital history
 * before the first collection date has no prices — positions value at zero and
 * the hero delta explodes against a cash-only base. The backfill fetches daily
 * closes once per instrument (MOEX ISS per-security history, OKX 1D candles)
 * and persists dated rows so the replay prices every day of the window.
 *
 * Idempotency: row ids follow the engine scheme (`source:instrumentId:TICKER:
 * date`), so re-fetches overwrite via bulkPut. The coverage gate skips an
 * instrument whose earliest row already reaches the window start (tolerance
 * absorbs weekends/holidays — first event dates often fall on non-trading
 * days). Today's row belongs to the quote refresh and is never written here;
 * manual rows are never overwritten. Narrow race (accepted): a manual row
 * entered *after* the backfill on an already-covered date coexists with the
 * auto row, and `priceAsOf` breaks same-date ties by iteration order — the
 * same class refreshQuotes guards against for today's row, but it cannot be
 * pre-empted here (the manual entry happens later).
 */
import type { PriceRecord, PriceSource } from "@core/db/records";
import { shiftIsoDays } from "@/utils/dates";
import { isCurrencyTicker, routeTickers, type QuoteTarget } from "./engine";
import { fetchMoexSecurityHistory } from "./moex";
import { fetchOkxCandles } from "./okx";

/**
 * Weekend/holiday slack: the earliest history row may legitimately lag the
 * first event date by a few days (a non-trading window start, or a listing a
 * couple of days after the first operation). Beyond the slack the instrument
 * is genuinely uncovered and gets (re)fetched.
 */
export const BACKFILL_TOLERANCE_DAYS = 7;

export interface BackfillItem {
  target: QuoteTarget;
  /** Inclusive fetch-window start (the first capital event date). */
  from: string;
  /** Inclusive fetch-window end (today); rows dated this day are skipped. */
  to: string;
}

/**
 * Which targets need a backfill. An instrument is covered when it has any
 * price row dated on or before `firstEventDate + tolerance` — its history
 * reaches the window start, so the capital replay can price every day. An
 * instrument with no rows at all always needs one. Returns [] when the window
 * has not started yet (first event date in the future).
 */
export function planBackfill(
  targets: readonly QuoteTarget[],
  prices: readonly PriceRecord[],
  firstEventDate: string,
  today: string,
): BackfillItem[] {
  if (firstEventDate > today) return [];
  const earliest = new Map<string, string>();
  for (const p of prices) {
    // Manual rows price exactly one day — they cannot establish that the
    // replay is covered across the window, so they don't count toward the gate.
    if (p.source === "manual") continue;
    const cur = earliest.get(p.instrument_id);
    if (cur === undefined || p.date < cur) earliest.set(p.instrument_id, p.date);
  }
  const cutoff = shiftIsoDays(firstEventDate, BACKFILL_TOLERANCE_DAYS);
  return targets
    .filter((t) => {
      const e = earliest.get(t.instrumentId);
      return e === undefined || e > cutoff;
    })
    .map((t) => ({ target: t, from: firstEventDate, to: today }));
}

/** A daily (date, close) point as returned by both history clients. */
export interface HistoryPoint {
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** Decimal string, > 0. */
  close: string;
}

/**
 * Build persistable rows for one target. Skips points dated `today` or later
 * (the quote refresh owns today's row — a history close would clobber the
 * fresher intraday quote) and dates that already carry a manual price row
 * (`manualDates` holds `${instrumentId}:${date}` keys). Ids match the engine
 * scheme, so a re-run is an idempotent bulkPut overwrite.
 */
export function buildBackfillRecords(
  target: QuoteTarget,
  points: readonly HistoryPoint[],
  source: PriceSource,
  today: string,
  manualDates: ReadonlySet<string>,
  ts: string,
): PriceRecord[] {
  const ticker = target.ticker.toUpperCase();
  const out: PriceRecord[] = [];
  for (const p of points) {
    if (p.date >= today) continue;
    if (manualDates.has(`${target.instrumentId}:${p.date}`)) continue;
    out.push({
      id: `${source}:${target.instrumentId}:${ticker}:${p.date}`,
      instrument_id: target.instrumentId,
      date: p.date,
      price: p.close,
      source,
      local_updated_at: ts,
    });
  }
  return out;
}

/**
 * Fetch one target's daily closes for [from, to]. Crypto tickers (pair suffix)
 * go to OKX 1D candles; `_TOM` FX/metals to MOEX currency SELT; the rest to
 * MOEX stock TQBR — the same routing rules the quote engine uses. Never
 * throws: failures land in `error` and partial points are returned, so the
 * caller decides whether to persist (it must not, on error — see the store).
 */
export async function fetchTargetHistory(
  target: QuoteTarget,
  from: string,
  to: string,
): Promise<{ points: HistoryPoint[]; source: PriceSource; error: string | null }> {
  const ticker = target.ticker.toUpperCase();
  const { okx } = routeTickers([ticker]);
  if (okx.length > 0) {
    const { candles, error } = await fetchOkxCandles(ticker, from, to);
    return { points: candles, source: "okx", error };
  }
  const board = isCurrencyTicker(ticker) ? "currency" : "stock";
  const { points, error } = await fetchMoexSecurityHistory(ticker, from, to, board);
  return { points, source: "moex", error };
}