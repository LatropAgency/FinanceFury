/**
 * Tests for analytics.ts (Snowball-parity derivations).
 *
 * Fixtures follow the ledger.test.ts `op()` pattern; ReadData is assembled
 * from minimal record helpers. Value math is verified step-by-step with the
 * decimal-string contract (pyStr output), e.g. 100 × 11 → "1100".
 */
import { describe, it, expect } from "vitest";
import type {
  AccountRecord,
  FxRateRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
} from "../../db/records";
import type { ReadData } from "../readData";
import {
  buildValueHistory,
  buildProfitHistory,
  buildDividendForecast,
  buildBenchmarkOverlay,
  buildRiskMetrics,
  buildDividendHistory,
  twrIndex,
  splitMovers,
} from "../analytics";
import { buildSummary } from "../portfolio";
import { pyDecimal, pySub, pyStr } from "../decimal";

let nextId = 0;

function account(partial: Partial<AccountRecord> & Pick<AccountRecord, "id" | "currency">): AccountRecord {
  return {
    name: partial.id,
    kind: "broker",
    include_in_capital: true,
    haircut_pct: "0",
    note: null,
    formula: null,
    parent_id: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
    ...partial,
  };
}

function instrument(partial: Partial<InstrumentRecord> & Pick<InstrumentRecord, "id" | "ticker">): InstrumentRecord {
  return {
    name: null,
    short_name: null,
    lat_name: null,
    issue_name: null,
    isin: null,
    reg_number: null,
    type_name: null,
    sec_type: null,
    face_value: null,
    list_level: null,
    mic: null,
    sector: null,
    currency: "RUB",
    aliases: [],
    moex_updated_at: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
    ...partial,
  };
}

function op(partial: Partial<OperationRecord> & Pick<OperationRecord, "op_date" | "type">): OperationRecord {
  nextId += 1;
  return {
    id: `op-${nextId}`,
    account_id: "acc-1",
    op_time: null,
    seq: 0,
    instrument_id: null,
    quantity: null,
    price: null,
    amount: "0",
    currency: "RUB",
    dividend_gross: null,
    tax: null,
    comment: null,
    source: "manual",
    source_hash: null,
    import_batch_id: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
    ...partial,
  };
}

function price(instrumentId: string, date: string, value: string): PriceRecord {
  nextId += 1;
  return {
    id: `price-${nextId}`,
    instrument_id: instrumentId,
    date,
    price: value,
    source: "manual",
    local_updated_at: "2024-01-01",
  };
}

function fx(currency: string, date: string, rubPerUnit: string): FxRateRecord {
  return {
    id: `fx-${currency}-${date}-${nextId++}`,
    currency,
    date,
    rub_per_unit: rubPerUnit,
    source: "manual",
    local_updated_at: "2024-01-01",
  };
}

function data(partial: Partial<ReadData>): ReadData {
  return {
    accounts: [],
    instruments: [],
    operations: [],
    prices: [],
    fxRates: [],
    balances: [],
    ...partial,
  };
}

describe("buildValueHistory", () => {
  it("replays on change days, backfills earliest price, forward-fills to asOf", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", price: "10", amount: "1000" }),
      ],
      prices: [
        price("SBER", "2024-01-15", "11"),
        price("SBER", "2024-02-10", "12"),
      ],
    });
    const pts = buildValueHistory(d, ["acc-1"], "RUB", "2024-03-01");

    // Change days: 01-10 (op), 01-15, 02-10 (prices); plus asOf 03-01.
    // 01-10 has no price ≤ date → backfill earliest row (11) → 1100.
    // Flow: the 01-10 buy (1000) is the only cash into the book.
    expect(pts).toEqual([
      { date: "2024-01-10", value: "1100", flow: "1000" },
      { date: "2024-01-15", value: "1100", flow: "0" },
      { date: "2024-02-10", value: "1200", flow: "0" },
      { date: "2024-03-01", value: "1200", flow: "0" }, // forward-filled, FX identity (RUB)
    ]);
  });

  it("converts foreign-account value per date via cx", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "USD" })],
      instruments: [instrument({ id: "AAPL", ticker: "AAPL", currency: "USD" })],
      operations: [
        op({ op_date: "2024-01-10", type: "buy", instrument_id: "AAPL", quantity: "10", price: "100", amount: "1000", currency: "USD" }),
      ],
      prices: [price("AAPL", "2024-02-10", "120")],
      fxRates: [fx("USD", "2024-02-10", "90")],
    });
    const pts = buildValueHistory(d, ["acc-1"], "RUB", "2024-02-10");

    // 02-10: 10 × 120 USD = 1200 → ×90 = 108000 RUB.
    expect(pts.at(-1)).toEqual({ date: "2024-02-10", value: "108000", flow: "0" });
    // 01-10: uncovered date → getRate falls back to the latest known rate (90,
    // see fx.test.ts): 10 × 120 backfilled USD × 90 = 108000 RUB, and the buy
    // flow converts too (1000 USD × 90 = 90000) instead of collapsing to ZERO.
    expect(pts).toEqual([
      { date: "2024-01-10", value: "108000", flow: "90000" },
      { date: "2024-02-10", value: "108000", flow: "0" },
    ]);
  });

  it("aggregates accounts with different change days (forward-fill across union)", () => {
    const d = data({
      accounts: [
        account({ id: "acc-1", currency: "RUB" }),
        account({ id: "acc-2", currency: "RUB" }),
      ],
      instruments: [
        instrument({ id: "SBER", ticker: "SBER" }),
        instrument({ id: "GAZP", ticker: "GAZP" }),
      ],
      operations: [
        op({ op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "10", amount: "1000" }),
        op({ account_id: "acc-2", op_date: "2024-01-20", type: "buy", instrument_id: "GAZP", quantity: "5", amount: "1000" }),
      ],
      prices: [
        price("SBER", "2024-02-01", "100"),
        price("GAZP", "2024-02-01", "200"),
      ],
    });
    const pts = buildValueHistory(d, ["acc-1", "acc-2"], "RUB", "2024-02-01");

    // 01-10: only acc-1 active (backfill 100 → 1000); acc-2 not yet → 0.
    expect(pts[0]).toEqual({ date: "2024-01-10", value: "1000", flow: "1000" });
    // 01-20: acc-1 forward-fills 1000, acc-2 backfills 200 × 5 = 1000.
    expect(pts[1]).toEqual({ date: "2024-01-20", value: "2000", flow: "1000" });
    // 02-01: 10×100 + 5×200 = 2000.
    expect(pts.at(-1)).toEqual({ date: "2024-02-01", value: "2000", flow: "0" });
  });

  it("skips zero-quantity positions and instruments without price rows", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [
        instrument({ id: "SBER", ticker: "SBER" }),
        instrument({ id: "NOFX", ticker: "NOFX" }),
      ],
      operations: [
        op({ op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", amount: "1000" }),
        op({ op_date: "2024-01-11", type: "sell", instrument_id: "SBER", quantity: "100", amount: "1100" }),
        op({ op_date: "2024-01-12", type: "buy", instrument_id: "NOFX", quantity: "10", amount: "500" }),
      ],
      prices: [price("SBER", "2024-01-10", "10")],
    });
    // NOFX has no price rows → skipped from value AND flow (a flow requires a
    // matching value contribution). SBER fully sold → 0 at asOf.
    const pts = buildValueHistory(d, ["acc-1"], "RUB", "2024-01-12");
    expect(pts.at(-1)).toEqual({ date: "2024-01-12", value: "0", flow: "0" });
  });

  it("trims leading zero points before the first funded position", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2024-01-20", type: "buy", instrument_id: "SBER", quantity: "10", amount: "1000" }),
      ],
      prices: [
        price("SBER", "2024-01-10", "10"), // price-only day before any position → 0
        price("SBER", "2024-01-20", "10"),
      ],
    });
    const pts = buildValueHistory(d, ["acc-1"], "RUB", "2024-01-25");
    // 01-10 trimmed; timeline starts at the first op (buy flow 1000 that day).
    expect(pts).toEqual([
      { date: "2024-01-20", value: "100", flow: "1000" },
      { date: "2024-01-25", value: "100", flow: "0" },
    ]);
  });

  it("keeps an all-zero series unchanged (nothing to trim against)", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "NOFX", ticker: "NOFX" })],
      operations: [
        op({ op_date: "2024-01-10", type: "buy", instrument_id: "NOFX", quantity: "10", amount: "500" }),
      ],
      prices: [], // no price rows → position skipped → value 0 everywhere
    });
    const pts = buildValueHistory(d, ["acc-1"], "RUB", "2024-01-12");
    // NOFX is unpriced → no value AND no flow (a flow requires a value contribution).
    expect(pts).toEqual([
      { date: "2024-01-10", value: "0", flow: "0" },
      { date: "2024-01-12", value: "0", flow: "0" },
    ]);
  });

  it("returns [] when no account has trading activity", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: [op({ op_date: "2024-01-10", type: "deposit", amount: "5000" })],
    });
    expect(buildValueHistory(d, ["acc-1"], "RUB", "2024-03-01")).toEqual([]);
  });
});

describe("buildDividendForecast", () => {
  it("averages per-share income across distinct dates × current quantity", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2024-01-01", type: "buy", instrument_id: "SBER", quantity: "100", amount: "1000" }),
        op({ op_date: "2024-03-01", type: "dividend", instrument_id: "SBER", amount: "500" }),
        op({ op_date: "2024-06-01", type: "dividend", instrument_id: "SBER", amount: "300" }),
      ],
    });
    // per-share: 500/100 = 5, 300/100 = 3 → avg 4 × 100 = 400.
    expect(buildDividendForecast(d, ["acc-1"], "RUB", "2024-06-01")).toEqual({
      items: [{ ticker: "SBER", forecast: "400" }],
      total: "400",
    });
  });

  it("uses quantity-at-payment-date per sample", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2024-01-01", type: "buy", instrument_id: "SBER", quantity: "100", amount: "1000" }),
        op({ op_date: "2024-03-01", type: "dividend", instrument_id: "SBER", amount: "500" }), // qty 100 → 5/sh
        op({ op_date: "2024-04-01", type: "sell", instrument_id: "SBER", quantity: "50", amount: "600" }),
        op({ op_date: "2024-06-01", type: "dividend", instrument_id: "SBER", amount: "600" }), // qty 50 → 12/sh
      ],
    });
    // avg (5 + 12) / 2 = 8.5 × 50 = 425.0 (Python-parity scale: 8.5e-1 × 50e0).
    expect(buildDividendForecast(d, ["acc-1"], "RUB", "2024-06-01")).toEqual({
      items: [{ ticker: "SBER", forecast: "425.0" }],
      total: "425.0",
    });
  });

  it("skips samples paid with no position and zero-qty tickers at asOf", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2024-01-01", type: "buy", instrument_id: "SBER", quantity: "100", amount: "1000" }),
        op({ op_date: "2024-04-01", type: "sell", instrument_id: "SBER", quantity: "100", amount: "1100" }),
        op({ op_date: "2024-06-01", type: "dividend", instrument_id: "SBER", amount: "500" }), // qty 0 → no sample
      ],
    });
    expect(buildDividendForecast(d, ["acc-1"], "RUB", "2024-06-01")).toEqual({
      items: [],
      total: "0",
    });
  });

  it("sorts items desc and sums totals across tickers", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [
        instrument({ id: "SBER", ticker: "SBER" }),
        instrument({ id: "GAZP", ticker: "GAZP" }),
      ],
      operations: [
        op({ op_date: "2024-01-01", type: "buy", instrument_id: "SBER", quantity: "10", amount: "1000" }),
        op({ op_date: "2024-01-01", type: "buy", instrument_id: "GAZP", quantity: "100", amount: "1000" }),
        op({ op_date: "2024-03-01", type: "dividend", instrument_id: "SBER", amount: "200" }), // 20/sh × 10 = 200
        op({ op_date: "2024-03-01", type: "dividend", instrument_id: "GAZP", amount: "100" }), // 1/sh × 100 = 100
      ],
    });
    const out = buildDividendForecast(d, ["acc-1"], "RUB", "2024-03-01");
    expect(out.items).toEqual([
      { ticker: "SBER", forecast: "200" },
      { ticker: "GAZP", forecast: "100" },
    ]);
    expect(out.total).toBe("300");
  });

  it("converts foreign-currency dividends via cx at the op date", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "USD" })],
      instruments: [instrument({ id: "AAPL", ticker: "AAPL", currency: "USD" })],
      operations: [
        op({ op_date: "2024-01-01", type: "buy", instrument_id: "AAPL", quantity: "10", amount: "1000", currency: "USD" }),
        op({ op_date: "2024-03-01", type: "dividend", instrument_id: "AAPL", amount: "10", currency: "USD" }),
      ],
      fxRates: [fx("USD", "2024-03-01", "90")],
    });
    // 10 USD / 10 shares = 1 USD/sh × 10 = 10 USD → ×90 = 900 RUB.
    expect(buildDividendForecast(d, ["acc-1"], "RUB", "2024-03-01")).toEqual({
      items: [{ ticker: "AAPL", forecast: "900" }],
      total: "900",
    });
  });

  it("returns empty when there are no dividend ops", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: [op({ op_date: "2024-01-01", type: "buy", instrument_id: null, amount: "1000" })],
    });
    expect(buildDividendForecast(d, ["acc-1"], "RUB", "2024-03-01")).toEqual({
      items: [],
      total: "0",
    });
  });
});

describe("buildBenchmarkOverlay", () => {
  const dates = ["2024-01-01", "2024-02-01", "2024-03-01"];

  it("forward-fills closes onto portfolio dates and indexes to 100", () => {
    const overlay = buildBenchmarkOverlay(dates, [
      { date: "2023-12-15", close: "100" },
      { date: "2024-02-01", close: "110" },
      { date: "2024-03-01", close: "121" },
    ]);
    expect(overlay).toEqual([
      { date: "2024-01-01", value: "100" }, // backfilled from 2023-12-15
      { date: "2024-02-01", value: "110" },
      { date: "2024-03-01", value: "121" },
    ]);
  });

  it("returns null when history doesn't reach the first portfolio date", () => {
    expect(
      buildBenchmarkOverlay(dates, [{ date: "2024-02-01", close: "110" }]),
    ).toBeNull();
  });

  it("returns null for empty inputs", () => {
    expect(buildBenchmarkOverlay([], [{ date: "2024-01-01", close: "100" }])).toBeNull();
    expect(buildBenchmarkOverlay(dates, [])).toBeNull();
  });
});

describe("twrIndex", () => {
  it("net of flows: a buy adds no fake return, a price move does", () => {
    // p0: buy 1000 (book 1000). p1: +10% price (1100, no trade).
    // p2: buy 1000 (book 2100) — the jump is cash, not return.
    const pts = [
      { date: "2024-01-01", value: "1000", flow: "1000" },
      { date: "2024-01-02", value: "1100", flow: "0" },
      { date: "2024-01-03", value: "2100", flow: "1000" },
    ];
    // R1 = 1100/1000 − 1 = +10% → 110. R2 = (2100−1000)/1100 − 1 = 0 → 110.
    // (A raw market-value rebase would instead paint the day-3 buy as +110%.)
    expect(twrIndex(pts)).toEqual(["100", "110", "110"]);
  });

  it("a sell removes cash without a fake drop", () => {
    const pts = [
      { date: "2024-01-01", value: "1000", flow: "1000" },
      { date: "2024-01-02", value: "1100", flow: "0" },
      { date: "2024-01-03", value: "100", flow: "-1000" }, // sell 1000, 100 left
    ];
    // R2 = (100 − (−1000))/1100 − 1 = 1100/1100 − 1 = 0 → 110.
    expect(twrIndex(pts)).toEqual(["100", "110", "110"]);
  });

  it("returns null for empty, non-positive base, or unparseable values", () => {
    expect(twrIndex([])).toBeNull();
    expect(twrIndex([{ date: "2024-01-01", value: "0", flow: "0" }])).toBeNull();
    expect(
      twrIndex([
        { date: "2024-01-01", value: "1000", flow: "1000" },
        { date: "2024-01-02", value: "abc", flow: "0" },
      ]),
    ).toBeNull();
  });

  it("a full liquidation keeps the realized gain instead of blanking the chart", () => {
    // Buy 1000, then sell everything for 1100 → +10% realized. The sell
    // proceeds make V − F positive, so the gain is kept (old rebase crashed to 0).
    const pts = [
      { date: "2024-01-01", value: "1000", flow: "1000" },
      { date: "2024-01-02", value: "0", flow: "-1100" },
    ];
    // R1 = (0 − (−1100))/1000 − 1 = +10% → 110.
    expect(twrIndex(pts)).toEqual(["100", "110"]);
  });

  it("an empty book holds flat; re-funding re-bases without a fake jump", () => {
    // Day 2: book collapses to 0 with no flow (V − F ≤ 0) → hold flat.
    // Day 3: re-fund 500 while prev is empty → no measurable return → flat, re-base.
    // Day 4: +10% price move off the re-funded base → 110.
    const pts = [
      { date: "2024-01-01", value: "1000", flow: "1000" },
      { date: "2024-01-02", value: "0", flow: "0" },
      { date: "2024-01-03", value: "500", flow: "500" },
      { date: "2024-01-04", value: "550", flow: "0" },
    ];
    expect(twrIndex(pts)).toEqual(["100", "100", "100", "110"]);
  });
});

describe("splitMovers", () => {
  it("gainers desc, losers asc, zero-change excluded", () => {
    const items = [
      { ticker: "A", change: 2 },
      { ticker: "B", change: -1 },
      { ticker: "C", change: 0 },
      { ticker: "D", change: 5 },
      { ticker: "E", change: -3.5 },
    ];
    expect(splitMovers(items)).toEqual({
      gainers: [
        { ticker: "D", change: 5 },
        { ticker: "A", change: 2 },
      ],
      losers: [
        { ticker: "E", change: -3.5 },
        { ticker: "B", change: -1 },
      ],
    });
  });
});

describe("buildRiskMetrics", () => {
  it("computes return, alpha, vol and drawdown from index-100 series", () => {
    // Portfolio 100 → 110 → 99: total −1%, drawdown (110−99)/110 = 10%.
    // Returns +10% / −10% → mean 0 → Sharpe 0; annualized vol ≈ 224.5%.
    const m = buildRiskMetrics(["100", "110", "99"], ["100", "105", "100"]);
    expect(m.totalReturnPct).toBe("-1.00");
    expect(m.benchmarkReturnPct).toBe("0");
    expect(m.alphaPct).toBe("-1.00");
    expect(m.maxDrawdownPct).toBe("10.0");
    expect(m.sharpe).toBe("0");
    expect(Number(m.annualVolPct)).toBeCloseTo(224.5, 1);
  });

  it("needs ≥ 2 points; vol/Sharpe need ≥ 3 (≥ 2 returns)", () => {
    expect(buildRiskMetrics(null, null).totalReturnPct).toBeNull();
    const two = buildRiskMetrics(["100", "110"], null);
    expect(two.totalReturnPct).toBe("10.0");
    expect(two.benchmarkReturnPct).toBeNull();
    expect(two.alphaPct).toBeNull();
    expect(two.annualVolPct).toBeNull();
    expect(two.sharpe).toBeNull();
    expect(two.maxDrawdownPct).toBe("0");
  });

  it("rejects unusable series (non-positive or unparseable values)", () => {
    expect(buildRiskMetrics(["100", "0"], null).totalReturnPct).toBeNull();
    expect(buildRiskMetrics(["100", "abc"], null).totalReturnPct).toBeNull();
  });
});

describe("buildDividendHistory", () => {
  const AS_OF = "2026-12-17";

  function divData(entries: ReadonlyArray<readonly [string, string]>): ReadData {
    return data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: entries.map(([date, amount]) => op({ op_date: date, type: "dividend", amount })),
    });
  }

  it("groups by year and rates growing full-coverage history 5/5", () => {
    const out = buildDividendHistory(
      divData([["2024-06-01", "100"], ["2025-06-01", "150"], ["2026-06-01", "200"]]),
      ["acc-1"],
      "RUB",
      AS_OF,
    );
    expect(out.years.map((y) => y.year)).toEqual([2024, 2025, 2026]);
    expect(out.years.map((y) => y.total)).toEqual(["100", "150", "200"]);
    expect(out.payYears).toBe(3);
    expect(out.trend).toBe("up"); // 200 vs avg(100,150) = 125 → +60%
    expect(out.rating).toBe(5); // coverage 1 × 0.6 + up 1 × 0.4
  });

  it("declining trend caps a full-coverage history at 4/5", () => {
    const out = buildDividendHistory(
      divData([["2024-06-01", "200"], ["2025-06-01", "100"], ["2026-06-01", "100"]]),
      ["acc-1"],
      "RUB",
      AS_OF,
    );
    expect(out.trend).toBe("down"); // last 100 vs avg(200,100) = 150 → −33%
    expect(out.rating).toBe(4); // coverage 1: 0.6 + 0.4 × 0.4 = 0.76 → round(3.8)
  });

  it("a single paying year caps the rating at 2/5", () => {
    const out = buildDividendHistory(divData([["2026-06-01", "100"]]), ["acc-1"], "RUB", AS_OF);
    expect(out.payYears).toBe(1);
    expect(out.trend).toBeNull();
    expect(out.rating).toBe(2);
  });

  it("payment gaps lower coverage; ops after asOf and other types are excluded", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: [
        op({ op_date: "2024-06-01", type: "dividend", amount: "100" }),
        op({ op_date: "2026-06-01", type: "dividend", amount: "100" }),
        op({ op_date: "2027-06-01", type: "dividend", amount: "999" }),
        op({ op_date: "2025-03-01", type: "buy", amount: "5000" }),
      ],
    });
    const out = buildDividendHistory(d, ["acc-1"], "RUB", AS_OF);
    expect(out.years.map((y) => y.year)).toEqual([2024, 2026]);
    expect(out.trend).toBe("flat"); // 100 vs 100 → within ±10%
    expect(out.rating).toBe(3); // 0.6 × 2/3 + 0.4 × 0.7 = 0.68 → round(3.4)
  });

  it("no dividend ops → empty result", () => {
    const out = buildDividendHistory(divData([]), ["acc-1"], "RUB", AS_OF);
    expect(out).toEqual({ years: [], payYears: 0, rating: 0, trend: null });
  });
});

describe("buildProfitHistory", () => {
  const AS_OF = "2024-09-01";

  function profitData(): ReadData {
    return data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2024-01-01", type: "deposit", amount: "10000" }),
        op({ op_date: "2024-01-02", type: "buy", instrument_id: "SBER", quantity: "10", price: "100", amount: "1000" }),
        op({ op_date: "2024-06-01", type: "dividend", amount: "300" }),
        op({ op_date: "2024-07-01", type: "withdrawal", amount: "2000" }),
      ],
      prices: [
        price("SBER", "2024-02-01", "150"),
        price("SBER", "2024-08-01", "120"),
      ],
    });
  }

  it("profit = (MV + cash) − net deposits; final point matches buildSummary", () => {
    const d = profitData();
    const pts = buildProfitHistory(d, ["acc-1"], "RUB", AS_OF);

    // Dates: op dates 01-01, 01-02, 06-01, 07-01 ∪ price dates 02-01, 08-01 ∪ asOf.
    // cash: 10000 → 9000 (buy) → 9300 (dividend) → 7300 (withdrawal).
    // MV: backfill earliest price (150) from 01-02 → 1500; 1200 from 08-01.
    expect(pts).toEqual([
      { date: "2024-01-01", profit: "0", netDeposits: "10000" },
      { date: "2024-01-02", profit: "500", netDeposits: "10000" },
      { date: "2024-02-01", profit: "500", netDeposits: "10000" },
      { date: "2024-06-01", profit: "800", netDeposits: "10000" },
      { date: "2024-07-01", profit: "800", netDeposits: "8000" },
      { date: "2024-08-01", profit: "500", netDeposits: "8000" },
      { date: "2024-09-01", profit: "500", netDeposits: "8000" },
    ]);

    // Parity with the «Прибыль» stat card at asOf: equity − (deposits − withdrawals).
    const s = buildSummary(d, "acc-1", AS_OF, "RUB");
    expect(
      pyStr(pySub(pyDecimal(s.equity), pySub(pyDecimal(s.deposits), pyDecimal(s.withdrawals)))),
    ).toBe(pts.at(-1)!.profit);
  });

  it("trims leading points with no profit and no deposits", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [op({ op_date: "2024-03-01", type: "deposit", amount: "500" })],
      // Price row before the first op → a zero-value date that must be trimmed.
      prices: [price("SBER", "2024-01-01", "10")],
    });
    const pts = buildProfitHistory(d, ["acc-1"], "RUB", "2024-03-01");
    // Pure deposit, nothing invested → value 500, net deposits 500 → profit 0.
    expect(pts).toEqual([{ date: "2024-03-01", profit: "0", netDeposits: "500" }]);
  });

  it("over-sold lots contribute negative market value (card parity)", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "GAZP", ticker: "GAZP" })],
      operations: [
        op({ op_date: "2024-01-01", type: "deposit", amount: "100000" }),
        op({ op_date: "2024-01-02", type: "buy", instrument_id: "GAZP", quantity: "100", price: "100", amount: "10000" }),
        op({ op_date: "2024-01-03", type: "sell", instrument_id: "GAZP", quantity: "150", price: "100", amount: "15000" }),
      ],
      prices: [price("GAZP", "2024-01-03", "80")],
    });
    const pts = buildProfitHistory(d, ["acc-1"], "RUB", "2024-01-03");
    // Lot qty −50 → MV −4000; cash 100000 − 10000 + 15000 = 105000.
    // profit = 105000 − 4000 − 100000 = 1000 — same as the stat card.
    expect(pts.at(-1)).toEqual({ date: "2024-01-03", profit: "1000", netDeposits: "100000" });
    const s = buildSummary(d, "acc-1", "2024-01-03", "RUB");
    expect(
      pyStr(pySub(pyDecimal(s.equity), pySub(pyDecimal(s.deposits), pyDecimal(s.withdrawals)))),
    ).toBe(pts.at(-1)!.profit);
  });
});