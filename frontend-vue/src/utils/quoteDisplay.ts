/**
 * Quote-price display conversion — the Asset page shows the quote price in the
 * display currency, but `PriceRecord` has no currency column: MOEX rows are
 * RUB, OKX crypto rows are USDT (≈USD), and manual overrides are typed
 * against the display-currency placeholder (already display currency).
 */
import type { FxRateRecord, PriceSource } from "@core/db/records";
import { cx } from "@core/domain/fx";
import { pyDecimal, pyStr } from "@core/domain/decimal";

/** Currency a stored price row is denominated in, by source. */
export function quoteSourceCurrency(source: PriceSource, displayCurrency: string): string {
  if (source === "moex") return "RUB";
  if (source === "okx") return "USD";
  return displayCurrency;
}

/**
 * Quote price converted to the display currency. `cx` is identity when the
 * source equals the display currency; a missing rate yields "0" — the same
 * fallback every portfolio builder uses, so screens stay consistent.
 * `asOf` picks the rate date; pass `ui.asOf` so the conversion matches the
 * portfolio builder's basis exactly.
 */
export function quoteDisplayPrice(
  price: string,
  source: PriceSource,
  asOf: string,
  rates: readonly FxRateRecord[],
  displayCurrency: string,
): string {
  return pyStr(
    cx(rates, pyDecimal(price), quoteSourceCurrency(source, displayCurrency), displayCurrency, asOf),
  );
}