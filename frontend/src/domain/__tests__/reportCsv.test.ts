/**
 * Tests for reportCsv.ts (monthly report export).
 *
 * Fixtures follow the analytics.test.ts helper pattern; money stays decimal
 * strings and FX goes through cached rates only (same rules as buildSummary).
 * Grouping/filtering take plain rows, so they are tested with literals.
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
import type { ReportRow } from "../reportCsv";
import {
  buildMonthlyReportRows,
  filterReportRows,
  groupReportRows,
  reportFilename,
  reportRowsToCsv,
} from "../reportCsv";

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

/**
 * Jan: deposit 50000, buy 10 SBER @ 100, fee 100. Feb: deposit 30000,
 * sell 4 @ 120, tax 50, withdrawal 2000. Prices 105 (Jan) / 110 (Feb).
 * Realized on the sale: 4 × (120 − 100) = 80.
 */
function tradingFixture(): ReadData {
  return data({
    accounts: [account({ id: "acc-1", currency: "RUB" })],
    instruments: [instrument({ id: "SBER", ticker: "SBER" })],
    operations: [
      op({ op_date: "2024-01-03", type: "deposit", amount: "50000" }),
      op({ op_date: "2024-01-05", type: "buy", instrument_id: "SBER", quantity: "10", price: "100", amount: "1000" }),
      op({ op_date: "2024-01-05", type: "fee", amount: "100" }),
      op({ op_date: "2024-02-10", type: "deposit", amount: "30000" }),
      op({ op_date: "2024-02-15", type: "sell", instrument_id: "SBER", quantity: "4", price: "120", amount: "480" }),
      op({ op_date: "2024-02-15", type: "tax", amount: "50" }),
      op({ op_date: "2024-02-20", type: "withdrawal", amount: "2000" }),
    ],
    prices: [
      price("SBER", "2024-01-20", "105"),
      price("SBER", "2024-02-10", "110"),
    ],
  });
}

describe("buildMonthlyReportRows", () => {
  it("aggregates ops per month with carried-forward period boundaries", () => {
    const rows = buildMonthlyReportRows(tradingFixture(), ["acc-1"], "RUB", "2024-03-01");
    expect(rows.map((r) => r.period)).toEqual(["2024-01", "2024-02", "2024-03"]);

    // Jan: 10 shares at the backfilled 105 price → end 1050; period starts at 0.
    expect(rows[0]).toMatchObject({
      period: "2024-01",
      value_start: "0",
      value_end: "1050",
      change: "1050",
      deposits: "50000",
      buys: "1000",
      fees: "100",
      sells: "0",
      trades: 1,
      realized: "0",
      taxes: "0",
      dividends: "0",
      withdrawals: "0",
    });

    // Feb: start = Jan end; 6 remaining shares at 110 → end 660; realized 80.
    expect(rows[1]).toMatchObject({
      period: "2024-02",
      value_start: "1050",
      value_end: "660",
      change: "-390",
      realized: "80",
      taxes: "50",
      buys: "0",
      sells: "480",
      trades: 1,
      deposits: "30000",
      withdrawals: "2000",
    });

    // Mar: asOf month with no ops — value carried forward, zero activity.
    expect(rows[2]).toMatchObject({
      period: "2024-03",
      value_start: "660",
      value_end: "660",
      change: "0",
      realized: "0",
      trades: 0,
      deposits: "0",
    });
  });

  it("converts foreign-currency ops into the reporting currency", () => {
    const d = data({
      accounts: [account({ id: "acc-us", currency: "USD" })],
      operations: [
        op({ account_id: "acc-us", op_date: "2024-01-15", type: "deposit", amount: "100", currency: "USD" }),
      ],
      fxRates: [fx("USD", "2024-01-01", "100")],
    });
    const rows = buildMonthlyReportRows(d, ["acc-us"], "RUB", "2024-03-01");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ period: "2024-01", deposits: "10000" });
  });

  it("sums net dividend income per month without counting trades", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: [
        op({ op_date: "2024-01-10", type: "dividend", amount: "500", dividend_gross: "578", tax: "78" }),
        op({ op_date: "2024-02-10", type: "dividend", amount: "300" }),
      ],
    });
    const rows = buildMonthlyReportRows(d, ["acc-1"], "RUB", "2024-03-01");
    expect(rows[0]).toMatchObject({ period: "2024-01", dividends: "500", trades: 0 });
    expect(rows[1]).toMatchObject({ period: "2024-02", dividends: "300" });
  });

  it("treats legacy empty amounts as zero instead of throwing", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: [op({ op_date: "2024-01-10", type: "fee", amount: "" })],
    });
    const rows = buildMonthlyReportRows(d, ["acc-1"], "RUB", "2024-03-01");
    expect(rows[0]).toMatchObject({ period: "2024-01", fees: "0", trades: 0 });
  });
});

function row(period: string, over: Partial<ReportRow> = {}): ReportRow {
  return {
    period,
    value_start: "0",
    value_end: "0",
    change: "0",
    realized: "0",
    dividends: "0",
    taxes: "0",
    fees: "0",
    buys: "0",
    sells: "0",
    trades: 0,
    deposits: "0",
    withdrawals: "0",
    ...over,
  };
}

describe("groupReportRows", () => {
  const rows = [
    row("2023-11", { value_start: "100", value_end: "120", change: "20", deposits: "100", trades: 1 }),
    row("2023-12", { value_start: "120", value_end: "140", change: "20", deposits: "50", trades: 2 }),
    row("2024-01", { value_start: "140", value_end: "160", change: "20", buys: "160", trades: 3 }),
    row("2024-02", { value_start: "160", value_end: "180", change: "20", sells: "90", trades: 4 }),
  ];

  it("month grouping is identity", () => {
    expect(groupReportRows(rows, "month")).toHaveLength(4);
  });

  it("quarter buckets span boundaries and keep first start / last end", () => {
    const q = groupReportRows(rows, "quarter");
    expect(q.map((r) => r.period)).toEqual(["2023-Q4", "2024-Q1"]);
    expect(q[0]).toMatchObject({ value_start: "100", value_end: "140", change: "40", deposits: "150", trades: 3 });
    expect(q[1]).toMatchObject({ value_start: "140", value_end: "180", buys: "160", sells: "90", trades: 7 });
  });

  it("year buckets merge everything", () => {
    const y = groupReportRows(rows, "year");
    expect(y.map((r) => r.period)).toEqual(["2023", "2024"]);
    expect(y[0]).toMatchObject({ value_start: "100", value_end: "140", deposits: "150", trades: 3 });
    expect(y[1]).toMatchObject({ value_start: "140", value_end: "180", trades: 7 });
  });
});

describe("filterReportRows", () => {
  const rows = [
    row("2023-06"),
    row("2024-01"),
    row("2024-02"),
    row("2024-03"),
  ];

  it("all keeps everything", () => {
    expect(filterReportRows(rows, "all", "2024-03-15")).toHaveLength(4);
  });

  it("1y keeps the trailing 12 months including the asOf month (2023-04..2024-03)", () => {
    expect(filterReportRows(rows, "1y", "2024-03-15").map((r) => r.period)).toEqual([
      "2023-06",
      "2024-01",
      "2024-02",
      "2024-03",
    ]);
  });

  it("3y reaches back three years", () => {
    expect(filterReportRows(rows, "3y", "2024-03-15")).toHaveLength(4);
  });

  it("ytd keeps the asOf calendar year", () => {
    expect(filterReportRows(rows, "ytd", "2024-03-15").map((r) => r.period)).toEqual(["2024-01", "2024-02", "2024-03"]);
  });
});

describe("reportRowsToCsv", () => {
  it("emits BOM + header + one row per period", () => {
    const csv = reportRowsToCsv(buildMonthlyReportRows(tradingFixture(), ["acc-1"], "RUB", "2024-03-01"));
    const lines = csv.split("\n");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(lines[0]).toBe(
      "\uFEFFperiod;value_start;value_end;change;realized;dividends;taxes;fees;buys;sells;trades;deposits;withdrawals",
    );
    expect(lines).toHaveLength(4);
    expect(lines[2]).toBe("2024-02;1050;660;-390;80;0;50;0;0;480;1;30000;2000");
    expect(reportFilename("month")).toBe("monthly_report.csv");
    expect(reportFilename("quarter")).toBe("quarterly_report.csv");
    expect(reportFilename("year")).toBe("yearly_report.csv");
  });
});