/**
 * getRate/convertAmount: the client-side uncovered-date fallback — when no
 * rate row exists on/before the date (no quote proxy → the CBR archive never
 * loads, only today's row is cached), the latest known row wins instead of
 * null, so historical charts/reports convert at the best available rate
 * instead of collapsing to zero. Covered dates keep the Python precedence.
 */
import { describe, it, expect } from "vitest";
import type { FxRateRecord } from "../../db/records";
import { convertAmount, getRate } from "../fx";
import { pyDecimal, pyStr } from "../decimal";

function rate(
  currency: string,
  date: string,
  rubPerUnit: string,
  source: "cbr" | "manual" = "cbr",
): FxRateRecord {
  return {
    id: `fx-${currency}-${date}-${source}`,
    currency,
    date,
    rub_per_unit: rubPerUnit,
    source,
    local_updated_at: `${date}T00:00:00Z`,
  };
}

describe("getRate uncovered-date fallback", () => {
  it("falls back to the latest known row when none covers the date", () => {
    const rates = [rate("USD", "2026-12-22", "80")];
    expect(pyStr(getRate(rates, "USD", "2026-06-01")!)).toBe("80");
  });

  it("converts at the fallback rate instead of collapsing to zero", () => {
    const rates = [rate("USD", "2026-12-22", "80")];
    expect(pyStr(convertAmount(rates, pyDecimal("8000"), "RUB", "USD", "2026-06-01"))).toBe("100");
  });

  it("keeps manual-over- cbr precedence on the fallback lookup", () => {
    const rates = [rate("USD", "2026-12-01", "70", "manual"), rate("USD", "2026-12-22", "80")];
    expect(pyStr(getRate(rates, "USD", "2026-06-01")!)).toBe("80");
  });

  it("still returns null when the currency has no rows at all", () => {
    expect(getRate([], "USD", "2026-06-01")).toBeNull();
    expect(pyStr(convertAmount([], pyDecimal("8000"), "RUB", "USD", "2026-06-01"))).toBe("0");
  });
});