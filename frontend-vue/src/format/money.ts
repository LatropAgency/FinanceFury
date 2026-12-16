/**
 * Display-only money/number formatting.
 *
 * Money invariant: storage is decimal STRINGS end-to-end (dot-decimal); these
 * helpers parse with decimal.js and hand Intl a Number for display only
 * (ru-RU shows comma decimals; stored values never change).
 */
import { Decimal } from "decimal.js";
import type { FxRateRecord } from "@core/db/records";
import { convertAmount } from "@core/domain/fx";
import { pyDecimal, pyStr } from "@core/domain/decimal";

/** Parse a stored decimal string (or number) exactly; empty/null → 0. */
export function moneyDecimal(value: string | number | null | undefined): Decimal {
  if (value === null || value === undefined || value === "") return new Decimal(0);
  return new Decimal(value);
}

export function formatAmount(
  value: string | number | null | undefined,
  localeTag: string,
  maxFractionDigits = 2,
): string {
  const d = moneyDecimal(value);
  return new Intl.NumberFormat(localeTag, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  }).format(d.toNumber());
}

export function formatMoney(
  value: string | number | null | undefined,
  currency: string,
  localeTag: string,
  maxFractionDigits = 2,
): string {
  const d = moneyDecimal(value);
  return new Intl.NumberFormat(localeTag, {
    style: "currency",
    currency,
    maximumFractionDigits: maxFractionDigits,
  }).format(d.toNumber());
}

/** ISO currency code → display symbol for the locale (e.g. "₽" for RUB). */
export function currencySymbol(currency: string, localeTag: string): string {
  const parts = new Intl.NumberFormat(localeTag, {
    style: "currency",
    currency,
    currencyDisplay: "symbol",
  }).formatToParts(0);
  return parts.find((p) => p.type === "currency")?.value ?? currency;
}

/** Null → em-dash (missing price / missing rate), never "0". */
export function formatMoneyOrNull(
  value: string | number | null | undefined,
  currency: string,
  localeTag: string,
  maxFractionDigits = 2,
): string {
  if (value === null || value === undefined) return "—";
  return formatMoney(value, currency, localeTag, maxFractionDigits);
}

/** Exact conversion of a stored decimal string via the domain FX engine. */
export function convertMoney(
  value: string,
  fromCurrency: string,
  toCurrency: string,
  rates: readonly FxRateRecord[],
  asOf: string,
): string {
  return pyStr(convertAmount(rates, pyDecimal(value), fromCurrency, toCurrency, asOf));
}

/** Convert a stored amount to the display currency and format it. */
export function formatMoneyConverted(
  value: string | number | null | undefined,
  fromCurrency: string,
  toCurrency: string,
  rates: readonly FxRateRecord[],
  asOf: string,
  localeTag: string,
  maxFractionDigits = 2,
): string {
  if (value === null || value === undefined) return "—";
  const converted = convertMoney(String(value), fromCurrency, toCurrency, rates, asOf);
  return formatMoney(converted, toCurrency, localeTag, maxFractionDigits);
}

/** Sum decimal strings exactly (empty list → "0"). */
export function sumMoney(values: readonly (string | null | undefined)[]): string {
  let acc = new Decimal(0);
  for (const v of values) {
    if (v !== null && v !== undefined && v !== "") acc = acc.plus(new Decimal(v));
  }
  return acc.toString();
}