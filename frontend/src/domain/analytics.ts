/**
 * Snowball-parity analytics — pure derivations over ReadData (no Vue/Dexie):
 * - buildValueHistory: securities-only market-value timeline in the reporting
 *   currency. The ledger is replayed only on change days (op dates + price-row
 *   dates); between them the last native amount is forward-filled, and each
 *   account's native value is FX-converted per date via cx (account-native →
 *   reporting). Prices are stamped "today" by the quote engine, so historical
 *   dates have no price rows — instruments fall back to their earliest known
 *   price row (backfill heuristic). Positions with zero quantity or no price
 *   rows at all are skipped.
 * - buildDividendForecast: avg per-share dividend income (unweighted mean
 *   across distinct dividend dates) × current quantity, per ticker, in the
 *   reporting currency. Quantity is replayed per distinct dividend date
 *   (memoized) and per as-of date.
 * - buildBenchmarkOverlay / indexToHundred: rebase portfolio and benchmark
 *   series to 100 at the start so they are comparable on one axis.
 * - splitMovers: gainers/losers split for the movers cards.
 *
 * Money stays decimal-STRINGS at module boundaries (pyStr); arithmetic uses
 * the Python-parity PyDecimal helpers from ./decimal.
 */
import type { OperationRecord, PriceRecord } from "../db/records";
import {
  type PyDecimal,
  parseDec,
  pyDecimal,
  pyStr,
  pyAdd,
  pyMul,
  pyDiv,
  pyCmp,
} from "./decimal";
import { replay } from "./ledger";
import { cx } from "./fx";
import { type ReadData, opsForAccount, accountCurrency } from "./readData";
import { makeTickerResolver } from "./portfolio";

const ZERO: PyDecimal = pyDecimal("0");
const HUNDRED: PyDecimal = pyDecimal("100");

/** `Decimal(op.amount or ZERO)` — null/empty amount means 0 (ledger parity). */
function parseAmount(raw: string | null | undefined): PyDecimal {
  return raw === null || raw === undefined || raw === "" ? ZERO : pyDecimal(raw);
}

function positive(raw: PyDecimal | null | undefined): raw is PyDecimal {
  return raw !== null && raw !== undefined && pyCmp(raw, ZERO) > 0;
}

// ---------------------------------------------------------------------------
// Value history
// ---------------------------------------------------------------------------

export interface ValueHistoryPoint {
  /** ISO date, ascending. */
  date: string;
  /** Σ securities market value in the reporting currency (cash excluded). */
  value: string;
}

interface AccountNativeSeries {
  /** Account native currency (uppercased). */
  native: string;
  /** Sorted change days: replay + revaluation happen exactly on these. */
  changeDates: string[];
  /** Change day → native market value recomputed on that day. */
  byDate: Map<string, PyDecimal>;
}

/**
 * Latest price ≤ date for a ticker, falling back to the earliest known row
 * (backfill: MOEX rows are stamped "today", so past dates would otherwise be
 * unpriced). null only when the instrument has no price rows at all.
 */
function priceFor(rows: readonly PriceRecord[] | undefined, date: string): PyDecimal | null {
  if (rows === undefined || rows.length === 0) return null;
  let best: PyDecimal | null = null;
  for (const p of rows) {
    if (p.date > date) break; // rows sorted ascending
    best = parseDec(p.price);
  }
  if (best !== null) return best;
  return parseDec(rows[0]!.price);
}

function buildAccountSeries(
  data: ReadData,
  accountId: string,
  asOf: string,
): AccountNativeSeries | null {
  const tickerOf = makeTickerResolver(data);
  const ops = opsForAccount(data, accountId).filter(
    (op) => op.op_date <= asOf && (op.type === "buy" || op.type === "sell"),
  );
  if (ops.length === 0) return null;

  const tradedTickers = new Set<string>();
  for (const op of ops) {
    const t = tickerOf(op);
    if (t !== null) tradedTickers.add(t);
  }
  if (tradedTickers.size === 0) return null;

  // Price rows for traded instruments only, merged per ticker (instruments
  // sharing a ticker are the same security on different boards).
  const idToTicker = new Map(data.instruments.map((i) => [i.id, i.ticker]));
  const rowsByTicker = new Map<string, PriceRecord[]>();
  const priceDates = new Set<string>();
  for (const p of data.prices) {
    if (p.date > asOf) continue;
    const t = idToTicker.get(p.instrument_id);
    if (t === undefined || !tradedTickers.has(t)) continue;
    let rows = rowsByTicker.get(t);
    if (!rows) {
      rows = [];
      rowsByTicker.set(t, rows);
    }
    rows.push(p);
    priceDates.add(p.date);
  }
  for (const rows of rowsByTicker.values()) {
    rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  const changeDates = [...new Set([...ops.map((op) => op.op_date), ...priceDates])].sort();

  const byDate = new Map<string, PyDecimal>();
  for (const date of changeDates) {
    const state = replay(ops, tickerOf, date);
    let value = ZERO;
    for (const [ticker, lot] of state.positions) {
      if (!positive(lot.quantity)) continue; // zero/negative qty contributes nothing
      const price = priceFor(rowsByTicker.get(ticker), date);
      if (price === null) continue; // no price rows at all → skip position
      value = pyAdd(value, pyMul(lot.quantity, price));
    }
    byDate.set(date, value);
  }

  return { native: accountCurrency(data, accountId), changeDates, byDate };
}

/**
 * Value timeline over the union of all accounts' change days (plus asOf).
 * Accounts with no trading activity in scope are skipped; before an account's
 * first change day it contributes 0; between change days its last native
 * amount is forward-filled and FX-converted at each output date. Leading
 * zero-value points (change days before the first funded position) are trimmed
 * so the timeline starts at the first investment; an all-zero series is kept
 * unchanged.
 */
export function buildValueHistory(
  data: ReadData,
  accountIds: readonly string[],
  reporting: string,
  asOf: string,
): ValueHistoryPoint[] {
  const series: AccountNativeSeries[] = [];
  for (const accountId of accountIds) {
    const s = buildAccountSeries(data, accountId, asOf);
    if (s !== null) series.push(s);
  }
  if (series.length === 0) return [];

  const dates = new Set<string>();
  for (const s of series) {
    for (const d of s.changeDates) dates.add(d);
  }
  dates.add(asOf);
  const sorted = [...dates].sort();

  // Forward-fill cursors: each series' last recomputed native amount.
  const cursors = series.map(() => ({ i: 0, last: null as PyDecimal | null }));
  const points: ValueHistoryPoint[] = [];
  for (const date of sorted) {
    let total = ZERO;
    for (let k = 0; k < series.length; k++) {
      const s = series[k]!;
      const c = cursors[k]!;
      while (c.i < s.changeDates.length && s.changeDates[c.i]! <= date) {
        c.last = s.byDate.get(s.changeDates[c.i]!) ?? null;
        c.i += 1;
      }
      if (c.last === null) continue; // account not yet funded/held on this date
      total = pyAdd(total, cx(data.fxRates, c.last, s.native, reporting, date));
    }
    points.push({ date, value: pyStr(total) });
  }

  // Trim leading zero points (change days before the first funded position):
  // they carry no chart information and would zero out indexToHundred's base.
  // An all-zero series is kept unchanged.
  const firstNonZero = points.findIndex((p) => {
    const v = parseDec(p.value);
    return v !== null && pyCmp(v, ZERO) > 0;
  });
  return firstNonZero > 0 ? points.slice(firstNonZero) : points;
}

// ---------------------------------------------------------------------------
// Dividend forecast
// ---------------------------------------------------------------------------

export interface DividendForecastItem {
  ticker: string;
  /** Expected income (reporting currency): avg per-share × current quantity. */
  forecast: string;
}

export interface DividendForecastOut {
  /** Sorted desc by forecast; zero-quantity tickers excluded. */
  items: DividendForecastItem[];
  total: string;
}

/**
 * Per-share dividend income averaged across distinct dividend dates, applied
 * to the current quantity. A (ticker, date) sample is skipped when no position
 * existed at the payment date; tickers with zero quantity at asOf are skipped.
 */
export function buildDividendForecast(
  data: ReadData,
  accountIds: readonly string[],
  reporting: string,
  asOf: string,
): DividendForecastOut {
  const tickerOf = makeTickerResolver(data);
  const accountOps = accountIds.map((id) => opsForAccount(data, id));

  // Dividend ops in scope, grouped by payment date.
  const opsByDate = new Map<string, OperationRecord[]>();
  for (const ops of accountOps) {
    for (const op of ops) {
      if (op.type !== "dividend" || op.op_date > asOf) continue;
      if (tickerOf(op) === null) continue;
      let list = opsByDate.get(op.op_date);
      if (!list) {
        list = [];
        opsByDate.set(op.op_date, list);
      }
      list.push(op);
    }
  }
  if (opsByDate.size === 0) return { items: [], total: "0" };
  const dates = [...opsByDate.keys()].sort();

  // Quantity replay, memoized per distinct dividend date + as-of.
  const qtyByDate = new Map<string, Map<string, PyDecimal>>();
  const replayQty = (date: string): Map<string, PyDecimal> => {
    const hit = qtyByDate.get(date);
    if (hit) return hit;
    const qty = new Map<string, PyDecimal>();
    for (const ops of accountOps) {
      const state = replay(ops, tickerOf, date);
      for (const [ticker, lot] of state.positions) {
        qty.set(ticker, pyAdd(qty.get(ticker) ?? ZERO, lot.quantity));
      }
    }
    qtyByDate.set(date, qty);
    return qty;
  };

  // Per-share samples per ticker per distinct dividend date.
  const samples = new Map<string, PyDecimal[]>();
  for (const date of dates) {
    const amounts = new Map<string, PyDecimal>();
    for (const op of opsByDate.get(date)!) {
      const ticker = tickerOf(op)!;
      const native = op.currency.toUpperCase();
      const amount = cx(data.fxRates, parseAmount(op.amount), native, reporting, date);
      amounts.set(ticker, pyAdd(amounts.get(ticker) ?? ZERO, amount));
    }
    const qty = replayQty(date);
    for (const [ticker, amount] of amounts) {
      const q = qty.get(ticker);
      if (!positive(q)) continue; // no position at the payment date → no sample
      const list = samples.get(ticker);
      if (list) list.push(pyDiv(amount, q));
      else samples.set(ticker, [pyDiv(amount, q)]);
    }
  }

  // Forecast = avg per-share × current quantity (as-of).
  const qtyNow = replayQty(asOf);
  const items: Array<{ ticker: string; forecast: PyDecimal }> = [];
  let total = ZERO;
  for (const [ticker, list] of samples) {
    const q = qtyNow.get(ticker);
    if (!positive(q)) continue; // skip zero-quantity tickers
    const avg = pyDiv(list.reduce(pyAdd, ZERO), pyDecimal(String(list.length)));
    const forecast = pyMul(avg, q);
    items.push({ ticker, forecast });
    total = pyAdd(total, forecast);
  }
  items.sort((a, b) => pyCmp(b.forecast, a.forecast));
  return {
    items: items.map((i) => ({ ticker: i.ticker, forecast: pyStr(i.forecast) })),
    total: pyStr(total),
  };
}

// ---------------------------------------------------------------------------
// Benchmark overlay (index-to-100)
// ---------------------------------------------------------------------------

export interface BenchmarkPoint {
  date: string;
  /** 100 × close(date) / close(first portfolio date). */
  value: string;
}

/**
 * Forward-fill benchmark closes onto portfolio dates and rebase both series
 * to 100 at the start. Returns null (no overlay) when history doesn't reach
 * the first portfolio date or the base close is unusable. `closes` ascending.
 */
export function buildBenchmarkOverlay(
  dates: readonly string[],
  closes: ReadonlyArray<{ date: string; close: string }>,
): BenchmarkPoint[] | null {
  if (dates.length === 0 || closes.length === 0) return null;
  const first = dates[0]!;
  let base: PyDecimal | null = null;
  for (const c of closes) {
    if (c.date > first) break;
    const v = parseDec(c.close);
    if (v !== null && pyCmp(v, ZERO) > 0) base = v;
  }
  if (base === null) return null;

  const out: BenchmarkPoint[] = [];
  let i = 0;
  let cur: PyDecimal = base;
  for (const date of dates) {
    while (i < closes.length && closes[i]!.date <= date) {
      const v = parseDec(closes[i]!.close);
      if (v !== null && pyCmp(v, ZERO) > 0) cur = v;
      i += 1;
    }
    out.push({ date, value: pyStr(pyDiv(pyMul(HUNDRED, cur), base)) });
  }
  return out;
}

/**
 * Rebase a money series to 100 at its first point (chart comparability).
 * null when the series is empty or the base is not positive.
 */
export function indexToHundred(values: readonly string[]): string[] | null {
  if (values.length === 0) return null;
  const base = parseDec(values[0] ?? "");
  if (!positive(base)) return null;
  return values.map((v) => {
    const d = parseDec(v);
    return d === null ? "0" : pyStr(pyDiv(pyMul(HUNDRED, d), base));
  });
}

// ---------------------------------------------------------------------------
// Movers
// ---------------------------------------------------------------------------

/**
 * Gainers = change > 0 desc; losers = change < 0 asc. Items without a change
 * (OKX quotes, manual prices) appear in neither list.
 */
export function splitMovers<T extends { change: number }>(
  items: readonly T[],
): { gainers: T[]; losers: T[] } {
  const gainers = items.filter((i) => i.change > 0).sort((a, b) => b.change - a.change);
  const losers = items.filter((i) => i.change < 0).sort((a, b) => a.change - b.change);
  return { gainers, losers };
}