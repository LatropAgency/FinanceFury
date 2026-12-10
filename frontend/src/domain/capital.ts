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
import type { AccountRecord } from "../db/records";
import {
  type PyDecimal,
  pyDecimal,
  pyAdd,
  pySub,
  pyMul,
  pyAbs,
  pyNeg,
  pyTruthy,
  pyStr,
} from "./decimal";
import { buildSummary } from "./portfolio";
import { evaluateFormula, FormulaError, type FormulaDate } from "./formulas";
import { convertAmount } from "./fx";
import {
  type ReadData,
  listIncludedInCapital,
  childCountsMap,
  balanceAsOf,
  distinctBalanceDates,
  distinctOpDates,
  tickerMap,
  priceAsOf,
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

// ---------------------------------------------------------------------------
// build_capital_history
// ---------------------------------------------------------------------------

export function buildCapitalHistory(
  data: ReadData,
  dates: readonly string[],
  currency: string | null = null,
): CapitalHistoryPointOut[] {
  if (dates.length === 0) {
    return [];
  }
  const reporting = (currency ?? "RUB").toUpperCase();
  const accounts = listIncludedInCapital(data);
  const childCounts = childCountsMap(data);
  const leafAccounts = accounts.filter((a) => (childCounts.get(a.id) ?? 0) === 0);
  const formulaAccounts = leafAccounts.filter((a) => a.formula);

  const eventDates = new Set(collectCapitalEventDates(data));
  // Non-formula capital is stepwise; only recompute on balance/broker event days.
  const changeDays = new Set<string>([dates[0], dates[dates.length - 1]]);
  for (const d of dates) {
    if (eventDates.has(d)) {
      changeDays.add(d);
    }
  }

  const staticCached = new Map<string, { total: string; byKind: Record<string, string> }>();
  for (const d of [...changeDays].sort()) {
    const summary = buildCapitalSummary(data, d, reporting, { skipFormulas: true });
    staticCached.set(d, { total: summary.total, byKind: summary.by_kind });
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
