import { describe, expect, it } from "vitest";
import type { FxRateRecord } from "@core/db/records";
import { quoteDisplayPrice, quoteSourceCurrency } from "../quoteDisplay";

const RATES: FxRateRecord[] = [
  {
    id: "fx-1",
    currency: "USD",
    date: "2026-12-01",
    rub_per_unit: "80",
    source: "cbr",
    local_updated_at: "2026-12-01T00:00:00.000Z",
  },
];

describe("quoteSourceCurrency", () => {
  it("maps moex→RUB, okx→USD, manual→display currency", () => {
    expect(quoteSourceCurrency("moex", "USD")).toBe("RUB");
    expect(quoteSourceCurrency("okx", "USD")).toBe("USD");
    expect(quoteSourceCurrency("manual", "USD")).toBe("USD");
  });
});

describe("quoteDisplayPrice", () => {
  it("converts a MOEX RUB price to USD at the stored rate", () => {
    expect(quoteDisplayPrice("160", "moex", "2026-12-10", RATES, "USD")).toBe("2");
  });

  it("converts an OKX USDT price to RUB at the stored rate", () => {
    expect(quoteDisplayPrice("100", "okx", "2026-12-10", RATES, "RUB")).toBe("8000");
  });

  it("is identity when the source currency equals the display currency", () => {
    expect(quoteDisplayPrice("160", "moex", "2026-12-10", RATES, "RUB")).toBe("160");
    expect(quoteDisplayPrice("100", "okx", "2026-12-10", RATES, "USD")).toBe("100");
  });

  it("passes manual overrides through untouched", () => {
    expect(quoteDisplayPrice("42.50", "manual", "2026-12-10", RATES, "USD")).toBe("42.50");
  });

  it("falls back to zero when no rate exists on or before the date", () => {
    expect(quoteDisplayPrice("160", "moex", "2026-12-10", [], "USD")).toBe("0");
  });
});