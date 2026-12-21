/**
 * Snowball-parity analytics — pure derivations over ReadData (no Vue/Dexie):
 * - buildValueHistory: securities-only market-value timeline in the reporting
 *   currency, plus each day's net cash flow (buys − sells) into the book. The
 *   ledger is replayed only on change days (op dates + price-row
 *   dates); between them the last native amount is forward-filled, and each
 *   account's native value is FX-converted per date via cx (account-native →
 *   reporting). Prices are stamped "today" by the quote engine, so historical
 *   dates have no price rows — instruments fall back to their earliest known
 *   price row (backfill heuristic). Positions with zero quantity or no price
 *   rows at all are skipped.
 * - buildProfitHistory: per-date profit timeline — (market value + cash) −
 *   (deposits − withdrawals), the stat-card definition, so the final point
 *   matches the «Прибыль» card at asOf; also exposes the net-deposit base for
 *   the chart's percent mode.
 * - buildDividendForecast: avg per-share dividend income (unweighted mean
 *   across distinct dividend dates) × current quantity, per ticker, in the
 *   reporting currency. Quantity is replayed per distinct dividend date
 *   (memoized) and per as-of date.
 * - buildBenchmarkOverlay: rebase the IMOEX benchmark series to 100 at the
 *   start so it is comparable with the portfolio TWR line on one axis.
 * - twrIndex: time-weighted index-100 series — chain-links daily returns net
 *   of each day's cash flow, so the chart/risk line reflects market performance
 *   only (buys/sells no longer create fake jumps).
 * - splitMovers: gainers/losers split for the movers cards.
 * - buildRiskMetrics: return/vol/Sharpe/drawdown/alpha over the index-100
 *   series (phase 5 diversification & risk analytics). The portfolio side must
 *   be the TWR series (twrIndex); the benchmark side is the IMOEX overlay.
 * - buildDividendHistory: received dividends grouped by calendar year plus a
 *   simplified reliability rating (payment coverage + payout trend).
 *
 * Money stays decimal-STRINGS at module boundaries (pyStr); arithmetic uses
 * the Python-parity PyDecimal helpers from ./decimal.
 */
import type { OperationRecord } from "../db/records";
import {
  Decimal,
  type PyDecimal,
  parseDec,
  pyDecimal,
  pyStr,
  pyAdd,
  pySub,
  pyMul,
  pyDiv,
  pyCmp,
} from "./decimal";
import { replay, replaySeries } from "./ledger";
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
  /**
   * Net cash injected into the securities book that day (buys +, sells −),
   * reporting currency. Feeds the time-weighted index (twrIndex) so buys/sells
   * don't masquerade as investment return. "0" on non-trading days.
   */
  flow: string;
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
 * Price rows for traded instruments only, merged per ticker (instruments
 * sharing a ticker are the same security on different boards).
 */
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

  const idToTicker = new Map(data.instruments.map((i) => [i.id, i.ticker]));
  const rowsByTicker = new Map<string, Array<{ date: string; price: PyDecimal | null }>>();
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
    rows.push({ date: p.date, price: parseDec(p.price) });
    priceDates.add(p.date);
  }
  for (const rows of rowsByTicker.values()) {
    rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  const changeDates = [...new Set([...ops.map((op) => op.op_date), ...priceDates])].sort();

  // Latest price ≤ date, falling back to the earliest known row (backfill:
  // MOEX rows are stamped "today", so past dates would otherwise be unpriced).
  // Ascending changeDates → one forward cursor per ticker.
  const priceCursors = new Map<string, number>();
  const priceForTicker = (ticker: string, date: string): PyDecimal | null => {
    const rows = rowsByTicker.get(ticker);
    if (rows === undefined || rows.length === 0) return null;
    let i = priceCursors.get(ticker) ?? 0;
    while (i < rows.length && rows[i]!.date <= date) i += 1;
    priceCursors.set(ticker, i);
    const best = i > 0 ? rows[i - 1]!.price : null;
    return best !== null ? best : rows[0]!.price;
  };

  const byDate = new Map<string, PyDecimal>();
  const snapshots = replaySeries(ops, tickerOf, changeDates);
  for (const date of changeDates) {
    const state = snapshots.get(date)!;
    let value = ZERO;
    for (const [ticker, lot] of state.positions) {
      if (!positive(lot.quantity)) continue; // zero/negative qty contributes nothing
      const price = priceForTicker(ticker, date);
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

  // Net cash into the securities book per day (buys +, sells −), reporting
  // currency. Only ops whose ticker actually contributes value (has a price row
  // ≤ asOf) are counted, so a flow never appears without a matching value
  // contribution — an unpriced buy would otherwise add flow with +0 value and
  // distort the day's return.
  const tickerOf = makeTickerResolver(data);
  const idToTicker = new Map(data.instruments.map((i) => [i.id, i.ticker]));
  const pricedTickers = new Set<string>();
  for (const p of data.prices) {
    if (p.date > asOf) continue;
    const t = idToTicker.get(p.instrument_id);
    if (t !== undefined) pricedTickers.add(t);
  }
  const flowByDate = new Map<string, PyDecimal>();
  for (const accountId of accountIds) {
    const native = accountCurrency(data, accountId);
    for (const op of opsForAccount(data, accountId)) {
      if (op.op_date > asOf) continue;
      if (op.type !== "buy" && op.type !== "sell") continue;
      const t = tickerOf(op);
      if (t === null || !pricedTickers.has(t)) continue;
      const mag = cx(data.fxRates, parseAmount(op.amount), native, reporting, op.op_date);
      const signed = op.type === "buy" ? mag : pySub(ZERO, mag);
      flowByDate.set(op.op_date, pyAdd(flowByDate.get(op.op_date) ?? ZERO, signed));
    }
  }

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
    points.push({ date, value: pyStr(total), flow: pyStr(flowByDate.get(date) ?? ZERO) });
  }

  // Trim leading zero points (change days before the first funded position):
  // they carry no chart information and would zero out twrIndex's base.
  // An all-zero series is kept unchanged.
  const firstNonZero = points.findIndex((p) => {
    const v = parseDec(p.value);
    return v !== null && pyCmp(v, ZERO) > 0;
  });
  return firstNonZero > 0 ? points.slice(firstNonZero) : points;
}

// ---------------------------------------------------------------------------
// Profit history
// ---------------------------------------------------------------------------

export interface ProfitHistoryPoint {
  /** ISO date, ascending. */
  date: string;
  /**
   * Profit in the reporting currency: (market value + cash) − (deposits −
   * withdrawals) — the «Прибыль» stat-card definition, so the final point
   * equals the card's value at asOf.
   */
  profit: string;
  /** Net deposit base (deposits − withdrawals) for the percent mode. */
  netDeposits: string;
}

/**
 * Profit timeline over op dates ∪ price dates ∪ asOf, across the given
 * accounts. One ledger walk per account (replaySeries) supplies cash and
 * positions; market value is revalued daily with the same latest-price /
 * backfill heuristic as buildValueHistory. FX conventions mirror
 * buildSummary: deposits/withdrawals convert at each op's date, cash and
 * market value at the output date (identity for same-currency scopes).
 * Leading all-zero points are trimmed (same rule as buildValueHistory).
 */
export function buildProfitHistory(
  data: ReadData,
  accountIds: readonly string[],
  reporting: string,
  asOf: string,
): ProfitHistoryPoint[] {
  const tickerOf = makeTickerResolver(data);

  const accounts = accountIds.map((id) => ({
    native: accountCurrency(data, id),
    ops: opsForAccount(data, id).filter((op) => op.op_date <= asOf),
  }));

  // Output dates: op dates ∪ price dates (≤ asOf) ∪ asOf.
  const dateSet = new Set<string>([asOf]);
  for (const a of accounts) {
    for (const op of a.ops) dateSet.add(op.op_date);
  }
  for (const p of data.prices) {
    if (p.date <= asOf) dateSet.add(p.date);
  }
  const dates = [...dateSet].sort();

  // Price rows per ticker, ascending (all instruments — positions may come
  // from corp actions, not just trades).
  const idToTicker = new Map(data.instruments.map((i) => [i.id, i.ticker]));
  const rowsByTicker = new Map<string, Array<{ date: string; price: PyDecimal }>>();
  for (const p of data.prices) {
    if (p.date > asOf) continue;
    const t = idToTicker.get(p.instrument_id);
    if (t === undefined) continue;
    const v = parseDec(p.price);
    if (v === null) continue;
    let rows = rowsByTicker.get(t);
    if (!rows) {
      rows = [];
      rowsByTicker.set(t, rows);
    }
    rows.push({ date: p.date, price: v });
  }
  for (const rows of rowsByTicker.values()) {
    rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  const priceCursors = new Map<string, number>();
  const priceForTicker = (ticker: string, date: string): PyDecimal | null => {
    const rows = rowsByTicker.get(ticker);
    if (rows === undefined || rows.length === 0) return null;
    let i = priceCursors.get(ticker) ?? 0;
    while (i < rows.length && rows[i]!.date <= date) i += 1;
    priceCursors.set(ticker, i);
    const best = i > 0 ? rows[i - 1]!.price : null;
    return best !== null ? best : rows[0]!.price;
  };

  // One ledger walk per account: cash + positions snapshots on every date.
  const snaps = accounts.map((a) => replaySeries(a.ops, tickerOf, dates));

  // Net deposit deltas per date in the reporting currency (converted at the
  // op's date — sumOpsConverted convention).
  const depositDelta = new Map<string, PyDecimal>();
  for (let k = 0; k < accounts.length; k++) {
    const a = accounts[k]!;
    for (const op of a.ops) {
      if (op.type !== "deposit" && op.type !== "withdrawal") continue;
      const mag = cx(data.fxRates, parseAmount(op.amount), a.native, reporting, op.op_date);
      const signed = op.type === "deposit" ? mag : pySub(ZERO, mag);
      depositDelta.set(op.op_date, pyAdd(depositDelta.get(op.op_date) ?? ZERO, signed));
    }
  }

  let netDeposits = ZERO;
  const points: ProfitHistoryPoint[] = [];
  for (const date of dates) {
    netDeposits = pyAdd(netDeposits, depositDelta.get(date) ?? ZERO);
    let value = ZERO;
    for (let k = 0; k < accounts.length; k++) {
      const snap = snaps[k]!.get(date)!;
      let mv = ZERO;
      for (const [ticker, lot] of snap.positions) {
        // Card parity (buildPositions mvTotal): every lot counts with its
        // signed quantity — an over-sold lot contributes negative market
        // value. (buildValueHistory skips those; TWR is a different series.)
        const price = priceForTicker(ticker, date);
        if (price === null) continue; // no price rows at all → skip position
        mv = pyAdd(mv, pyMul(lot.quantity, price));
      }
      value = pyAdd(value, cx(data.fxRates, pyAdd(mv, snap.cash), accounts[k]!.native, reporting, date));
    }
    points.push({ date, profit: pyStr(pySub(value, netDeposits)), netDeposits: pyStr(netDeposits) });
  }

  // Trim leading points with neither profit nor deposits yet.
  const firstMeaningful = points.findIndex((p) => pyCmp(parseDec(p.profit) ?? ZERO, ZERO) !== 0
    || pyCmp(parseDec(p.netDeposits) ?? ZERO, ZERO) !== 0);
  return firstMeaningful > 0 ? points.slice(firstMeaningful) : points;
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
 * Time-weighted index-100 series. Chain-links each day's return net of that
 * day's cash flow — R_d = (V_d − F_d) / V_{d−1} — so a buy/sell no longer shows
 * up as a fake jump: the line tracks market performance only. This is the
 * series the chart and buildRiskMetrics consume (Snowball-style TWR).
 *
 * Standard daily approximation: the flow is netted at the day's close, so the
 * intraday move on freshly traded shares is treated as return (negligible on
 * daily data). A full liquidation is not a bail-out — the sell proceeds make
 * V_d − F_d positive, so the realized gain/loss is kept as return. Days where
 * the book is empty (V_d − F_d ≤ 0), or the prior day was empty (re-funding,
 * no return measurable across the gap), hold the index flat and re-base at the
 * next value. Returns null only when the series is empty, the base is not
 * positive, or a value/flow is unparseable.
 */
export function twrIndex(points: readonly ValueHistoryPoint[]): string[] | null {
  if (points.length === 0) return null;
  const base = parseDec(points[0]!.value);
  if (!positive(base)) return null;
  const out: string[] = [pyStr(HUNDRED)];
  let idx = HUNDRED;
  let prev = base;
  for (let i = 1; i < points.length; i++) {
    const v = parseDec(points[i]!.value);
    const f = parseDec(points[i]!.flow);
    if (v === null || f === null) return null;
    if (pyCmp(prev, ZERO) <= 0) {
      // Prior day was an empty book: no return is measurable across the gap.
      // Hold flat and re-base at the (re-funded) current value.
      out.push(pyStr(idx));
      prev = v;
      continue;
    }
    const num = pySub(v, f);
    if (pyCmp(num, ZERO) <= 0) {
      // Book value did not exceed the day's cash flow (empty book or an
      // anomalous collapse): no defined return — hold flat, re-base at v.
      out.push(pyStr(idx));
      prev = v;
      continue;
    }
    idx = pyDiv(pyMul(idx, num), prev);
    out.push(pyStr(idx));
    prev = v;
  }
  return out;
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

// ---------------------------------------------------------------------------
// Risk metrics vs benchmark (phase 5)
// ---------------------------------------------------------------------------

export interface RiskMetricsOut {
  /** Portfolio total return over the series (%), index-100 basis. */
  totalReturnPct: string | null;
  /** Benchmark total return over the same span (%); null without overlay. */
  benchmarkReturnPct: string | null;
  /** totalReturnPct − benchmarkReturnPct (pp); null when either side is missing. */
  alphaPct: string | null;
  /** Annualized stdev of simple returns (%) — needs ≥ 3 points. */
  annualVolPct: string | null;
  /** Sharpe ratio (rf = 0), annualized — null when stdev is 0 or < 3 points. */
  sharpe: string | null;
  /** Largest peak-to-trough decline (%), positive number. */
  maxDrawdownPct: string | null;
}

/** Trading days per year, for annualizing vol/Sharpe. */
const TRADING_DAYS = 252;

const EMPTY_METRICS: RiskMetricsOut = {
  totalReturnPct: null,
  benchmarkReturnPct: null,
  alphaPct: null,
  annualVolPct: null,
  sharpe: null,
  maxDrawdownPct: null,
};

interface SeriesStats {
  /** (last/first − 1) × 100. */
  totalPct: PyDecimal;
  /** Annualized sample stdev of simple returns (%); null for < 2 returns. */
  volPct: PyDecimal | null;
  /** mean/std × √252; null when volPct is null or zero. */
  sharpe: PyDecimal | null;
  /** Max peak-to-trough drawdown (%), positive. */
  drawdownPct: PyDecimal;
}

/**
 * Stats over an index-100 series (decimal-string values). Returns null when
 * there are < 2 points or any value is unusable (unparseable or ≤ 0), so the
 * caller never divides by a non-positive base.
 */
function seriesStats(values: readonly string[]): SeriesStats | null {
  if (values.length < 2) return null;
  const parsed: PyDecimal[] = [];
  for (const v of values) {
    const d = parseDec(v);
    if (d === null || pyCmp(d, ZERO) <= 0) return null;
    parsed.push(d);
  }

  const first = parsed[0]!;
  const last = parsed[parsed.length - 1]!;
  const one = pyDecimal("1");
  const totalPct = pyMul(pySub(pyDiv(last, first), one), HUNDRED);

  // Max drawdown on the running peak.
  let peak = first;
  let drawdown = ZERO;
  for (const v of parsed) {
    if (pyCmp(v, peak) > 0) peak = v;
    const dd = pyMul(pyDiv(pySub(peak, v), peak), HUNDRED);
    if (pyCmp(dd, drawdown) > 0) drawdown = dd;
  }

  // Simple returns → mean, sample stdev, Sharpe (rf = 0).
  const returns: PyDecimal[] = [];
  for (let i = 1; i < parsed.length; i++) {
    returns.push(pySub(pyDiv(parsed[i]!, parsed[i - 1]!), one));
  }
  let volPct: PyDecimal | null = null;
  let sharpe: PyDecimal | null = null;
  if (returns.length >= 2) {
    const n = pyDecimal(String(returns.length));
    const mean = pyDiv(returns.reduce(pyAdd, ZERO), n);
    const sqSum = returns.reduce(
      (acc, r) => pyAdd(acc, pyMul(pySub(r, mean), pySub(r, mean))),
      ZERO,
    );
    // sqrt goes through decimal.js (PyDecimal has no sqrt); the re-parse is
    // exact enough for display-only statistics.
    const std = pyDecimal(pyDiv(sqSum, pySub(n, one)).v.sqrt().toString());
    const stdAnnual = pyDecimal(std.v.times(new Decimal(TRADING_DAYS).sqrt()).toString());
    volPct = pyMul(stdAnnual, HUNDRED);
    if (pyCmp(stdAnnual, ZERO) > 0) {
      sharpe = pyDecimal(
        pyDiv(mean, std).v.times(new Decimal(TRADING_DAYS).sqrt()).toString(),
      );
    }
  }
  return { totalPct, volPct, sharpe, drawdownPct: drawdown };
}

/**
 * Portfolio vs IMOEX risk/return metrics from the two index-100 series (values
 * as decimal strings). Everything is null unless the portfolio series has ≥ 2
 * usable points; benchmark-derived fields additionally need a usable overlay.
 * Vol/Sharpe need ≥ 3 points (≥ 2 returns). The portfolio side is a TWR price
 * return on the securities book (dividends are cash, excluded); IMOEX is also a
 * price index, so alpha stays comparable.
 */
export function buildRiskMetrics(
  portfolioIdx: readonly string[] | null,
  benchmarkIdx: readonly string[] | null,
): RiskMetricsOut {
  if (portfolioIdx === null || portfolioIdx.length === 0) return EMPTY_METRICS;
  const stats = seriesStats(portfolioIdx);
  if (stats === null) return EMPTY_METRICS;
  const bench = benchmarkIdx === null ? null : seriesStats(benchmarkIdx);

  let alphaPct: string | null = null;
  if (bench !== null) {
    alphaPct = pyStr(pySub(stats.totalPct, bench.totalPct));
  }
  return {
    totalReturnPct: pyStr(stats.totalPct),
    benchmarkReturnPct: bench !== null ? pyStr(bench.totalPct) : null,
    alphaPct,
    annualVolPct: stats.volPct !== null ? pyStr(stats.volPct) : null,
    sharpe: stats.sharpe !== null ? pyStr(stats.sharpe) : null,
    maxDrawdownPct: pyStr(stats.drawdownPct),
  };
}

// ---------------------------------------------------------------------------
// Dividend reliability + growth-by-year (phase 5)
// ---------------------------------------------------------------------------

export interface DividendYearPoint {
  year: number;
  /** Net dividend income for the calendar year (reporting currency). */
  total: string;
}

export type DividendTrend = "up" | "flat" | "down";

export interface DividendReliabilityOut {
  /** Paying years ascending; years with zero income excluded. */
  years: DividendYearPoint[];
  /** Distinct paying years. */
  payYears: number;
  /** Simplified 0..5 rating (Snowball-style: payment coverage + trend). */
  rating: number;
  /** Last paying year vs the mean of earlier ones; null with < 2 paying years. */
  trend: DividendTrend | null;
}

/**
 * Received dividends grouped by calendar year (reporting currency, same
 * conversion rules as the forecast), plus a simplified reliability rating:
 *
 * - coverage = paying years ÷ years since the first payment (0..1);
 * - trend compares the last paying year against the mean of earlier ones
 *   (> +10% = up, < −10% = down, else flat);
 * - rating = round(5 × (0.6 × coverage + 0.4 × trendScore)) where trendScore
 *   is up 1 / flat 0.7 / down 0.4 / unknown 0.5; a single paying year caps
 *   the rating at 2 (too little history to call it reliable).
 *
 * Uses the user's own dividend operations — not ISS official dividend
 * history (announced share dividends are deliberately out of scope).
 */
export function buildDividendHistory(
  data: ReadData,
  accountIds: readonly string[],
  reporting: string,
  asOf: string,
): DividendReliabilityOut {
  const byYear = new Map<number, PyDecimal>();
  for (const accountId of accountIds) {
    for (const op of opsForAccount(data, accountId)) {
      if (op.type !== "dividend" || op.op_date > asOf) continue;
      const amount = cx(
        data.fxRates,
        parseAmount(op.amount),
        op.currency.toUpperCase(),
        reporting,
        op.op_date,
      );
      const year = Number(op.op_date.slice(0, 4));
      byYear.set(year, pyAdd(byYear.get(year) ?? ZERO, amount));
    }
  }

  const years: DividendYearPoint[] = [...byYear.entries()]
    .filter(([, total]) => pyCmp(total, ZERO) > 0)
    .map(([year, total]) => ({ year, total: pyStr(total) }))
    .sort((a, b) => a.year - b.year);

  if (years.length === 0) {
    return { years: [], payYears: 0, rating: 0, trend: null };
  }

  const payYears = years.length;
  const firstYear = years[0]!.year;
  const asOfYear = Number(asOf.slice(0, 4));
  const span = Math.max(1, asOfYear - firstYear + 1);
  const coverage = Math.min(1, payYears / span);

  // Trend: last paying year vs the mean of the earlier paying years.
  let trend: DividendTrend | null = null;
  if (payYears >= 2) {
    const last = pyDecimal(years[payYears - 1]!.total);
    const earlier = years.slice(0, payYears - 1);
    const avg = pyDiv(
      earlier.reduce((acc, y) => pyAdd(acc, pyDecimal(y.total)), ZERO),
      pyDecimal(String(earlier.length)),
    );
    const ratio = pyDiv(last, avg);
    if (pyCmp(ratio, pyDecimal("1.1")) > 0) trend = "up";
    else if (pyCmp(ratio, pyDecimal("0.9")) < 0) trend = "down";
    else trend = "flat";
  }

  const trendScore = trend === "up" ? 1 : trend === "flat" ? 0.7 : trend === "down" ? 0.4 : 0.5;
  let raw = 0.6 * coverage + 0.4 * trendScore;
  if (payYears < 2) raw = Math.min(raw, 0.4); // thin history caps at 2/5
  const rating = Math.max(0, Math.min(5, Math.round(5 * raw)));

  return { years, payYears, rating, trend };
}