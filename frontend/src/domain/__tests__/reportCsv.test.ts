/**
 * Tests for reportCsv.ts (monthly report export).
 *
 * Fixtures follow the analytics.test.ts helper pattern; money stays decimal
 * strings and FX goes through cached rates only (same rules as buildSummary).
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
import { buildMonthlyReportCsv, buildMonthlyReportRows, monthlyReportFilename } from "../reportCsv";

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
  it("aggregates ops per month with carried-forward month-end value", () => {
    const rows = buildMonthlyReportRows(tradingFixture(), ["acc-1"], "RUB", "2024-03-01");
    expect(rows.map((r) => r.month)).toEqual(["2024-01", "2024-02", "2024-03"]);

    // Jan: 10 shares at the backfilled 105 price → end 1050.
    expect(rows[0]).toMatchObject({
      value_end: "1050",
      change: "1050",
      deposits: "50000",
      buys: "1000",
      fees: "100",
      sells: "0",
      trades: 1,
      realized: "0",
      taxes: "0",
      withdrawals: "0",
    });

    // Feb: 6 remaining shares at 110 → end 660; realized 80 on the sale.
    expect(rows[1]).toMatchObject({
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
    expect(rows[0]).toMatchObject({ month: "2024-01", deposits: "10000" });
  });

  it("treats legacy empty amounts as zero instead of throwing", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      operations: [op({ op_date: "2024-01-10", type: "fee", amount: "" })],
    });
    const rows = buildMonthlyReportRows(d, ["acc-1"], "RUB", "2024-03-01");
    expect(rows[0]).toMatchObject({ month: "2024-01", fees: "0", trades: 0 });
  });
});

describe("buildMonthlyReportCsv", () => {
  it("emits BOM + header + one row per month", () => {
    const csv = buildMonthlyReportCsv(tradingFixture(), ["acc-1"], "RUB", "2024-03-01");
    const lines = csv.split("\n");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(lines[0]).toBe(
      "\uFEFFmonth;value_end;change;realized;taxes;fees;buys;sells;trades;deposits;withdrawals",
    );
    expect(lines).toHaveLength(4);
    expect(lines[2]).toBe("2024-02;660;-390;80;50;0;0;480;1;30000;2000");
    expect(monthlyReportFilename()).toBe("monthly_report.csv");
  });
});