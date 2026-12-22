import { describe, expect, it } from "vitest";
import type { FxRateRecord, OperationType } from "@core/db/records";
import { summarizeOperations } from "../operation-stats";

function op(type: OperationType, amount: string, currency = "RUB", opDate = "2026-08-01") {
  return { type, amount, currency, op_date: opDate };
}

function usdRate(rubPerUnit: string, date = "2026-08-01"): FxRateRecord {
  return {
    id: "fx-usd",
    currency: "USD",
    date,
    rub_per_unit: rubPerUnit,
    source: "cbr",
    local_updated_at: "2026-08-01T00:00:00.000Z",
  };
}

describe("summarizeOperations", () => {
  it("empty list → zero stats", () => {
    const s = summarizeOperations([], [], "RUB");
    expect(s.count).toBe(0);
    expect(Number(s.net)).toBe(0);
    expect(s.negative).toBe(false);
  });

  it("deposit/dividend inflow, every other type outflow", () => {
    const s = summarizeOperations(
      [
        op("deposit", "100.00"),
        op("dividend", "50.00"),
        op("buy", "30.00"),
        op("withdrawal", "20.00"),
        op("fee", "5.00"),
        op("tax", "10.00"),
        op("split", "0"), // corp action: cash untouched, ±0 is harmless
      ],
      [],
      "RUB",
    );
    expect(s.count).toBe(7);
    expect(Number(s.net)).toBe(85);
    expect(s.negative).toBe(false);
  });

  it("net negative flips the flag", () => {
    const s = summarizeOperations([op("deposit", "10.00"), op("withdrawal", "40.00")], [], "RUB");
    expect(Number(s.net)).toBe(-30);
    expect(s.negative).toBe(true);
  });

  it("converts foreign-currency rows to the display currency", () => {
    const s = summarizeOperations(
      [op("deposit", "100", "USD"), op("deposit", "1000", "RUB")],
      [usdRate("95")],
      "RUB",
    );
    expect(Number(s.net)).toBe(10500);
  });

  it("currency without any rate contributes 0 (core convert_amount semantics)", () => {
    const s = summarizeOperations([op("deposit", "100", "USD"), op("deposit", "1000")], [], "RUB");
    expect(Number(s.net)).toBe(1000);
  });

  it("keeps decimal-string exactness (no float drift)", () => {
    const s = summarizeOperations([op("deposit", "0.1"), op("withdrawal", "0.2")], [], "RUB");
    expect(s.net).toBe("-0.1");
    expect(s.negative).toBe(true);
  });
});