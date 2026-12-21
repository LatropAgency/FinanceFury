/**
 * Port of backend/app/services/fx_convert.py + the CbrService.get_rate lookup
 * (backend/app/services/cbr.py, backend/app/repositories/fx.py).
 *
 * Client-side differences (locked decisions):
 * - There is no on-demand remote fetch, so `ensure_rate` (CBR HTTP fallback)
 *   collapses to `get_rate` — cache lookups only. "cbr"-sourced rows are
 *   written by the explicit Settings › Курсы daily sync and by imported
 *   history; ad-hoc overrides are `manual`. Lookup precedence still mirrors
 *   get_rate: newer of latest-manual vs latest-cbr on-or-before the date wins.
 * - Uncovered dates fall back to the latest known row instead of null: with
 *   no quote proxy the CBR archive never loads, so only today's row exists
 *   and every historical date would convert to zero. Charts and reports
 *   convert at the best available rate instead of collapsing.
 *
 * Money-as-string: inputs/outputs are PyDecimal; callers serialize with pyStr.
 */
import type { FxRateRecord, FxSource } from "../db/records";
import { type PyDecimal, pyDecimal, pyMul, pyDiv } from "./decimal";

const ZERO: PyDecimal = pyDecimal("0");
const ONE: PyDecimal = pyDecimal("1");

/** Python FxRepository.get_latest: newest row for `currency`/`source` with date ≤ asOf. */
export function getLatestRate(
  rates: readonly FxRateRecord[],
  currency: string,
  asOf: string,
  source: FxSource,
): FxRateRecord | null {
  const code = currency.toUpperCase();
  let best: FxRateRecord | null = null;
  for (const r of rates) {
    if (r.currency.toUpperCase() !== code || r.source !== source) {
      continue;
    }
    if (r.date > asOf) {
      continue;
    }
    if (best === null || r.date > best.date) {
      best = r;
    }
  }
  return best;
}

/**
 * Python CbrService.get_rate: RUB → 1; otherwise the newer of the latest
 * manual and latest cbr rates on-or-before `asOf`; null when neither exists.
 *
 * Client-side fallback: when no row covers `asOf`, the latest known row wins
 * (see module docstring) — null only when the currency has no rows at all.
 */
export function getRate(
  rates: readonly FxRateRecord[],
  currency: string,
  asOf: string,
): PyDecimal | null {
  const code = currency.toUpperCase();
  if (code === "RUB") {
    return ONE;
  }
  return newerOf(rates, code, asOf) ?? newerOf(rates, code, "9999-12-31");
}

/** Newer of latest-manual vs latest-cbr on-or-before `asOf`; null if neither. */
function newerOf(rates: readonly FxRateRecord[], code: string, asOf: string): PyDecimal | null {
  const manual = getLatestRate(rates, code, asOf, "manual");
  const cbr = getLatestRate(rates, code, asOf, "cbr");
  if (manual && cbr) {
    return manual.date >= cbr.date
      ? pyDecimal(manual.rub_per_unit)
      : pyDecimal(cbr.rub_per_unit);
  }
  if (manual) {
    return pyDecimal(manual.rub_per_unit);
  }
  if (cbr) {
    return pyDecimal(cbr.rub_per_unit);
  }
  return null;
}

/**
 * Python convert_amount with `ensure_rate(...) or get_rate(...)` collapsed to
 * cache-only lookup (no remote CBR fetch client-side).
 */
export function convertAmount(
  rates: readonly FxRateRecord[],
  amount: PyDecimal,
  fromCurrency: string,
  toCurrency: string,
  asOf: string,
): PyDecimal {
  const source = fromCurrency.toUpperCase();
  const target = toCurrency.toUpperCase();
  if (source === target) {
    return amount;
  }
  if (source === "RUB" && target !== "RUB") {
    const rate = getRate(rates, target, asOf);
    if (rate === null || rate.v.isZero()) {
      return ZERO;
    }
    return pyDiv(amount, rate);
  }
  if (target === "RUB" && source !== "RUB") {
    const rate = getRate(rates, source, asOf);
    if (rate === null) {
      return ZERO;
    }
    return pyMul(amount, rate);
  }
  const fromRate = getRate(rates, source, asOf);
  const toRate = getRate(rates, target, asOf);
  if (fromRate === null || toRate === null || toRate.v.isZero()) {
    return ZERO;
  }
  return pyDiv(pyMul(amount, fromRate), toRate);
}

/** _cx helper: identity when FX is not needed or provider is absent. */
export function cx(
  rates: readonly FxRateRecord[] | null,
  amount: PyDecimal,
  native: string,
  reporting: string,
  on: string,
): PyDecimal {
  if (rates === null || native.toUpperCase() === reporting.toUpperCase()) {
    return amount;
  }
  return convertAmount(rates, amount, native, reporting, on);
}