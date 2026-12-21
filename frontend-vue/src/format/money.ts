/**
 * Display-only money/number formatting.
 *
 * Money invariant: storage is decimal STRINGS end-to-end (dot-decimal); these
 * helpers parse with decimal.js and hand Intl a Number for display only
 * (ru-RU shows comma decimals; stored values never change).
 */
import { Decimal } from "decimal.js";
import { getActivePinia } from "pinia";
import { useUiStore } from "@/stores/ui";

/** Privacy mask shown instead of every amount while «Скрыть суммы» is on. */
export const AMOUNT_MASK = "•••••";

/** Reads the persisted privacy flag; false outside a Pinia context (tests/scripts). */
function amountsHidden(): boolean {
  // getActivePinia() returns undefined (not null) when no Pinia is installed.
  return getActivePinia() != null && useUiStore().hideAmounts;
}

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
  if (amountsHidden()) return AMOUNT_MASK;
  const d = moneyDecimal(value);
  return new Intl.NumberFormat(localeTag, {
    style: "currency",
    currency,
    maximumFractionDigits: maxFractionDigits,
  }).format(d.toNumber());
}

/** Chart axis/tooltip numbers: compact notation, masked in privacy mode. */
export function formatCompactNumber(value: number, localeTag: string, maxFractionDigits = 1): string {
  if (amountsHidden()) return AMOUNT_MASK;
  return new Intl.NumberFormat(localeTag, {
    notation: "compact",
    maximumFractionDigits: maxFractionDigits,
  }).format(value);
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