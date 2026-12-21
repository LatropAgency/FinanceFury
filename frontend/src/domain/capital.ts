/**
 * Port of backend/app/services/capital.py — multi-account capital read models.
 *
 * Pure functions over ReadData (see ./readData.ts). Money-as-string: DTO
 * amount fields are decimal STRINGS; dates are ISO strings.
 *
 * Client-side differences (locked decisions):
 * - No remote CBR fetch: conversions use locally cached fx_rates only.
 * - `_crypto_to_usdt` uses `ensure_usdt_price`'s read path only (`get_usdt_price`
 *   semantics: `COIN-USDT` instrument price via cache lookup, no fetch
 *   fallback) — on-demand OKX fetching is P5. A cache miss yields ZERO,
 *   matching Python when the service cannot produce a price.
 * - Reporting-currency default is "RUB" (backend defaults to settings).
 * - `attach_component_amounts` is API-layer decoration and intentionally
 *   not ported here.
 */
import type { AccountRecord, InstrumentRecord } from "../db/records";
import {
  type PyDecimal,
  pyDecimal,
  pyAdd,
  pySub,
  pyMul,
  pyAbs,
  pyNeg,
  pyCmp,
  pyTruthy,
  pyStr,
} from "./decimal";
import { buildSummary, makeTickerResolver } from "./portfolio";
import { evaluateFormula, FormulaError, type FormulaDate } from "./formulas";
import { convertAmount } from "./fx";
import { replaySeries, type LedgerSnapshot } from "./ledger";
import {
  type ReadData,
  listIncludedInCapital,
  childCountsMap,
  balanceAsOf,
  distinctBalanceDates,
  distinctOpDates,
  tickerMap,
  priceAsOf,
  opsForAccount,
} from "./readData";

const ZERO: PyDecimal = pyDecimal("0");
const ONE: PyDecimal = pyDecimal("1");

export interface CapitalComponentOut {
  account_id: string;
  name: string;
  kind: string;
  currency: string;
  amount_native: string;
  amount_reporting: string;
  haircut_pct: string;
  parent_id: string | null;
  parent_name: string | null;
}

export interface CapitalSummaryOut {
  as_of: string;
  currency: string;
  total: string;
  components: CapitalComponentOut[];
  by_kind: Record<string, string>;
}

export interface CapitalHistoryPointOut {
  date: string;
  total: string;
  by_kind: Record<string, string>;
}
/** Python collect_capital_event_dates: balance dates + leaf-broker op dates. */
export function collectCapitalEventDates(data: ReadData): string[] {
  const eventDates = new Set<string>(distinctBalanceDates(data));
  const childCounts = childCountsMap(data);
  for (const account of listIncludedInCapital(data)) {
    if (account.kind !== "broker") {
      continue;
    }
    if ((childCounts.get(account.id) ?? 0) > 0) {
      continue;
    }
    for (const d of distinctOpDates(data, account.id)) {
      eventDates.add(d);
    }
  }
  return [...eventDates].sort();
}

function iterDays(dateFrom: string, dateTo: string): string[] {
  if (dateTo < dateFrom) {
    return [];
  }
  const days: string[] = [];
  const cursor = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  while (cursor.getTime() <= end.getTime()) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Python resolve_capital_history_dates. */
export function resolveCapitalHistoryDates(
  data: ReadData,
  opts: { dateFrom?: string; dateTo?: string; dates?: readonly string[]; today?: string } = {},
): string[] {
  if (opts.dates && opts.dates.length > 0) {
    const filtered = opts.dates.filter(
      (d) =>
        (opts.dateFrom === undefined || d >= opts.dateFrom) &&
        (opts.dateTo === undefined || d <= opts.dateTo),
    );
    return [...new Set(filtered)].sort();
  }
  const eventDates = collectCapitalEventDates(data);
  if (eventDates.length === 0) {
    return [];
  }
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const start = opts.dateFrom ?? eventDates[0];
  let end = opts.dateTo;
  if (end === undefined) {
    let maxEvent = eventDates[0];
    for (const d of eventDates) {
      if (d > maxEvent) {
        maxEvent = d;
      }
    }
    end = maxEvent > today ? maxEvent : today;
  }
  if (end < start) {
    return [];
  }
  return iterDays(start, end);
}

// ---------------------------------------------------------------------------
// helpers (mirror backend/app/services/capital.py private functions)
// ---------------------------------------------------------------------------

function isoToFormulaDate(iso: string): FormulaDate {
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
  };
}

/** Python `_crypto_to_usdt` — read path only (cache-only client port). */
function cryptoToUsdt(
  data: ReadData,
  amount: PyDecimal,
  coin: string,
  asOf: string,
): PyDecimal | null {
  const upper = coin.toUpperCase();
  if (upper === "USDT") {
    return amount;
  }
  const instruments = tickerMap(data);
  const instrument = instruments.get(`${upper}-USDT`);
  if (!instrument) {
    return null;
  }
  const row = priceAsOf(data, instrument.id, asOf);
  if (!row) {
    return null;
  }
  return pyMul(amount, pyDecimal(row.price));
}

/** Python `_account_to_reporting` — crypto routes through USDT then USD. */
function accountToReporting(
  data: ReadData,
  account: AccountRecord,
  amount: PyDecimal,
  reporting: string,
  asOf: string,
): PyDecimal {
  if (account.kind === "crypto") {
    const usdtAmount = cryptoToUsdt(data, amount, account.currency, asOf);
    if (usdtAmount === null) {
      return ZERO;
    }
    // Treat USDT as USD for fiat FX conversion.
    return convertAmount(data.fxRates, usdtAmount, "USD", reporting, asOf);
  }
  return convertAmount(data.fxRates, amount, account.currency, reporting, asOf);
}

/** Python `_latest_balance`. */
function latestBalance(data: ReadData, accountId: string, asOf: string): PyDecimal {
  const row = balanceAsOf(data, accountId, asOf);
  return row ? pyDecimal(row.amount) : ZERO;
}

/** Python `Decimal(account.haircut_pct or ZERO)` — a zero value like "0.0000"
 * is falsy as a Decimal, so it collapses to scale-0 ZERO. */
function haircutOf(account: AccountRecord): PyDecimal {
  const h = pyDecimal(account.haircut_pct);
  return pyTruthy(h) ? h : ZERO;
}

/** Python `_apply_haircut` — payable accounts are always negative. */
function applyHaircut(account: AccountRecord, native: PyDecimal): PyDecimal {
  const haircut = haircutOf(account);
  const afterHaircut = pyMul(native, pySub(ONE, haircut));
  if (account.kind === "payable") {
    return pyNeg(pyAbs(afterHaircut));
  }
  return afterHaircut;
}

/** Python `_native_amount` — broker equity, formula, or latest balance. */
function nativeAmount(data: ReadData, account: AccountRecord, asOf: string): PyDecimal {
  if (account.kind === "broker") {
    return pyDecimal(buildSummary(data, account.id, asOf, account.currency).equity);
  }
  if (account.formula) {
    try {
      return evaluateFormula(account.formula, { asOf: isoToFormulaDate(asOf) });
    } catch (err) {
      if (err instanceof FormulaError) {
        return ZERO;
      }
      throw err;
    }
  }
  return latestBalance(data, account.id, asOf);
}

// ---------------------------------------------------------------------------
// build_capital_summary
// ---------------------------------------------------------------------------

export function buildCapitalSummary(
  data: ReadData,
  asOf: string,
  currency: string | null = null,
  opts: { skipFormulas?: boolean } = {},
): CapitalSummaryOut {
  const reporting = (currency ?? "RUB").toUpperCase();
  const accounts = listIncludedInCapital(data);
  const childCounts = childCountsMap(data);
  // Groups are containers only — capital values leaf accounts.
  const leafAccounts = accounts.filter((a) => (childCounts.get(a.id) ?? 0) === 0);

  const components: CapitalComponentOut[] = [];
  const byKind = new Map<string, PyDecimal>();
  const parentNames = new Map(data.accounts.map((a) => [a.id, a.name]));

  for (const account of leafAccounts) {
    if (opts.skipFormulas && account.formula) {
      continue;
    }
    const native = nativeAmount(data, account, asOf);
    const afterHaircut = applyHaircut(account, native);
    const reportingAmount = accountToReporting(data, account, afterHaircut, reporting, asOf);
    components.push({
      account_id: account.id,
      name: account.name,
      kind: account.kind,
      currency: account.currency,
      amount_native: pyStr(afterHaircut),
      amount_reporting: pyStr(reportingAmount),
      haircut_pct: pyStr(haircutOf(account)),
      parent_id: account.parent_id,
      parent_name: account.parent_id !== null ? parentNames.get(account.parent_id) ?? null : null,
    });
    byKind.set(account.kind, pyAdd(byKind.get(account.kind) ?? ZERO, reportingAmount));
  }

  let total = ZERO;
  for (const c of components) {
    total = pyAdd(total, pyDecimal(c.amount_reporting));
  }
  return {
    as_of: asOf,
    currency: reporting,
    total: pyStr(total),
    components,
    by_kind: Object.fromEntries([...byKind.entries()].map(([k, v]) => [k, pyStr(v)])),
  };
}

/** Python `_formula_contributions` — daily valuation for formula accounts only. */
function formulaContributions(
  data: ReadData,
  accounts: readonly AccountRecord[],
  asOf: string,
  reporting: string,
): { total: PyDecimal; byKind: Map<string, PyDecimal> } {
  let total = ZERO;
  const byKind = new Map<string, PyDecimal>();
  for (const account of accounts) {
    let native: PyDecimal;
    try {
      native = evaluateFormula(account.formula ?? "", { asOf: isoToFormulaDate(asOf) });
    } catch (err) {
      if (err instanceof FormulaError) {
        native = ZERO;
      } else {
        throw err;
      }
    }
    const afterHaircut = applyHaircut(account, native);
    const reportingAmount = accountToReporting(data, account, afterHaircut, reporting, asOf);
    total = pyAdd(total, reportingAmount);
    byKind.set(account.kind, pyAdd(byKind.get(account.kind) ?? ZERO, reportingAmount));
  }
  return { total, byKind };
}

/** Python `_merge_by_kind` — left keys keep order, right values added. */
function mergeByKind(
  left: Record<string, string>,
  right: Map<string, PyDecimal>,
): Record<string, string> {
  const merged: Record<string, string> = { ...left };
  for (const [key, value] of right) {
    merged[key] = pyStr(pyAdd(pyDecimal(merged[key] ?? "0"), value));
  }
  return merged;
}

/**
 * Prices indexed per instrument: ascending unique-date rows (first row wins on
 * duplicate dates, matching priceAsOf's strict `>` comparison).
 */
function priceRowsById(
  data: ReadData,
): Map<string, Array<{ date: string; price: string }>> {
  const raw = new Map<string, Map<string, string>>();
  for (const p of data.prices) {
    let byDate = raw.get(p.instrument_id);
    if (!byDate) {
      byDate = new Map();
      raw.set(p.instrument_id, byDate);
    }
    if (!byDate.has(p.date)) {
      byDate.set(p.date, p.price);
    }
  }
  const out = new Map<string, Array<{ date: string; price: string }>>();
  for (const [id, byDate] of raw) {
    out.set(
      id,
      [...byDate.entries()]
        .map(([date, price]) => ({ date, price }))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    );
  }
  return out;
}

/**
 * Native broker equity (cash + market value) from a replay snapshot. Mirrors
 * buildSummary's native equity: skips zero-quantity lots, uses priceAsOf, and
 * sums positions in buildPositions' market_value-descending order.
 */
function equityFromSnapshot(
  snapshot: LedgerSnapshot,
  instruments: Map<string, InstrumentRecord>,
  date: string,
  priceAt: (instrumentId: string, date: string) => PyDecimal | null,
): PyDecimal {
  const entries: Array<{ mv: PyDecimal | null }> = [];
  for (const [ticker, lot] of snapshot.positions) {
    if (lot.quantity.v.isZero()) {
      continue;
    }
    const inst = instruments.get(ticker);
    const price = inst ? priceAt(inst.id, date) : null;
    entries.push({ mv: price ? pyMul(price, lot.quantity) : null });
  }
  entries.sort((a, b) => pyCmp(b.mv ?? ZERO, a.mv ?? ZERO));
  let marketValue = ZERO;
  for (const entry of entries) {
    marketValue = pyAdd(marketValue, entry.mv ?? ZERO);
  }
  return pyAdd(marketValue, snapshot.cash);
}

/** Forward-filled latest balance per date (mirrors latestBalance/balanceAsOf). */
function balanceSeries(
  data: ReadData,
  accountId: string,
  dates: readonly string[],
): Map<string, PyDecimal> {
  // balanceAsOf keeps the first row on duplicate dates (strict `>` comparison).
  const byDate = new Map<string, string>();
  for (const b of data.balances) {
    if (b.account_id === accountId && !byDate.has(b.date)) {
      byDate.set(b.date, b.amount);
    }
  }
  const sorted = [...byDate.keys()].sort();
  const values = new Map<string, PyDecimal>();
  let i = 0;
  let last = ZERO;
  for (const d of dates) {
    while (i < sorted.length && sorted[i]! <= d) {
      last = pyDecimal(byDate.get(sorted[i]!)!);
      i += 1;
    }
    values.set(d, last);
  }
  return values;
}

// ---------------------------------------------------------------------------
// build_capital_history
// ---------------------------------------------------------------------------

export function buildCapitalHistory(
  data: ReadData,
  dates: readonly string[],
  currency: string | null = null,
  opts: { everyDay?: boolean } = {},
): CapitalHistoryPointOut[] {
  if (dates.length === 0) {
    return [];
  }
  const reporting = (currency ?? "RUB").toUpperCase();
  const accounts = listIncludedInCapital(data);
  const childCounts = childCountsMap(data);
  const leafAccounts = accounts.filter((a) => (childCounts.get(a.id) ?? 0) === 0);
  const formulaAccounts = leafAccounts.filter((a) => a.formula);
  const staticAccounts = leafAccounts.filter((a) => !a.formula);

  const eventDates = new Set(collectCapitalEventDates(data));
  // Backend parity: non-formula capital is stepwise, recomputed only on
  // balance/broker event days (backend capital.py change_days). `everyDay`
  // opts into recomputing the whole spine so price/FX movement shows on the
  // chart between events — the Vue app passes it, the parity port keeps the
  // default.
  const changeDays = new Set<string>(
    opts.everyDay ? dates : [dates[0], dates[dates.length - 1]],
  );
  if (!opts.everyDay) {
    for (const d of dates) {
      if (eventDates.has(d)) {
        changeDays.add(d);
      }
    }
  }
  const sortedChangeDays = [...changeDays].sort();

  // Replay each broker ledger once across all change days; non-broker accounts
  // forward-fill their latest balance.
  const tickerOf = makeTickerResolver(data);
  const instruments = tickerMap(data);
  const priceRows = priceRowsById(data);
  const nativeSeries = new Map<string, Map<string, PyDecimal>>();
  for (const account of staticAccounts) {
    if (account.kind === "broker") {
      const snapshots = replaySeries(
        opsForAccount(data, account.id),
        tickerOf,
        sortedChangeDays,
      );
      // Ascending change days → advance one cursor per instrument (priceAsOf semantics).
      const cursors = new Map<string, { i: number; last: PyDecimal | null }>();
      const priceAt = (instrumentId: string, date: string): PyDecimal | null => {
        const rows = priceRows.get(instrumentId);
        if (!rows) {
          return null;
        }
        let cursor = cursors.get(instrumentId);
        if (!cursor) {
          cursor = { i: 0, last: null };
          cursors.set(instrumentId, cursor);
        }
        while (cursor.i < rows.length && rows[cursor.i]!.date <= date) {
          cursor.last = pyDecimal(rows[cursor.i]!.price);
          cursor.i += 1;
        }
        return cursor.last;
      };
      const values = new Map<string, PyDecimal>();
      for (const d of sortedChangeDays) {
        values.set(d, equityFromSnapshot(snapshots.get(d)!, instruments, d, priceAt));
      }
      nativeSeries.set(account.id, values);
    } else {
      nativeSeries.set(account.id, balanceSeries(data, account.id, sortedChangeDays));
    }
  }

  const staticCached = new Map<string, { total: string; byKind: Record<string, string> }>();
  for (const d of sortedChangeDays) {
    let total = ZERO;
    const byKind = new Map<string, PyDecimal>();
    for (const account of staticAccounts) {
      const native = nativeSeries.get(account.id)!.get(d) ?? ZERO;
      const reportingAmount = accountToReporting(
        data,
        account,
        applyHaircut(account, native),
        reporting,
        d,
      );
      total = pyAdd(total, reportingAmount);
      byKind.set(account.kind, pyAdd(byKind.get(account.kind) ?? ZERO, reportingAmount));
    }
    staticCached.set(d, {
      total: pyStr(total),
      byKind: Object.fromEntries([...byKind.entries()].map(([k, v]) => [k, pyStr(v)])),
    });
  }

  const points: CapitalHistoryPointOut[] = [];
  let last = staticCached.get(dates[0])!;
  for (const d of dates) {
    if (staticCached.has(d)) {
      last = staticCached.get(d)!;
    }
    if (formulaAccounts.length > 0) {
      const formula = formulaContributions(data, formulaAccounts, d, reporting);
      points.push({
        date: d,
        total: pyStr(pyAdd(pyDecimal(last.total), formula.total)),
        by_kind: mergeByKind(last.byKind, formula.byKind),
      });
    } else {
      points.push({ date: d, total: last.total, by_kind: last.byKind });
    }
  }
  return points;
}

/** Python collect_history_dates — sorted distinct balance dates. */
export function collectHistoryDates(data: ReadData): string[] {
  return distinctBalanceDates(data);
}
