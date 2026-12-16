/**
 * buildPositions tests for the `showSold` option (Snowball parity, phase 3).
 *
 * Fixtures follow the ledger.test.ts `op()` pattern; ReadData is assembled
 * from minimal record helpers. Fully-sold lots (zero quantity) are dropped
 * by default to keep the parity fixtures unchanged; `showSold: true` keeps
 * them with realized profit and missing prices.
 */
import { describe, it, expect } from "vitest";
import type {
  AccountRecord,
  InstrumentRecord,
  OperationRecord,
} from "../../db/records";
import type { ReadData } from "../readData";
import { buildPositions } from "../portfolio";

let nextId = 0;

function account(id: string, currency: string): AccountRecord {
  return {
    id,
    name: id,
    kind: "broker",
    currency,
    include_in_capital: true,
    haircut_pct: "0",
    note: null,
    formula: null,
    parent_id: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
  };
}

function instrument(id: string, ticker: string): InstrumentRecord {
  nextId += 1;
  return {
    id,
    ticker,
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

function readData(): ReadData {
  return {
    accounts: [account("acc-1", "RUB")],
    instruments: [instrument("inst-sber", "SBER")],
    operations: [
      op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "inst-sber", quantity: "100", price: "10.00", amount: "1000.00" }),
      op({ id: "s1", op_date: "2024-02-10", type: "sell", instrument_id: "inst-sber", quantity: "100", price: "12.00", amount: "1200.00" }),
    ],
    prices: [],
    fxRates: [],
    balances: [],
  };
}

describe("buildPositions — showSold", () => {
  it("fully-sold lot is hidden by default (parity fixtures stay green)", () => {
    const positions = buildPositions(readData(), "acc-1", "2024-03-01");
    expect(positions).toHaveLength(0);
  });

  it("showSold keeps the sold lot with realized profit and missing price", () => {
    const positions = buildPositions(readData(), "acc-1", "2024-03-01", { showSold: true });
    expect(positions).toHaveLength(1);
    const pos = positions[0];
    expect(pos.ticker).toBe("SBER");
    expect(pos.quantity).toBe("0");
    expect(pos.cost).toBe("0");
    expect(pos.realized).toBe("200.00"); // 1200.00 − 100 × 10.00
    expect(pos.market_value).toBeNull(); // no price rows → null, not "0"
    expect(pos.missing_price).toBe(true);
  });

  it("open positions are unaffected by showSold", () => {
    const base = readData();
    const data: ReadData = {
      ...base,
      operations: [
        ...base.operations,
        op({ id: "b2", op_date: "2024-01-20", type: "buy", instrument_id: "inst-sber", quantity: "10", price: "10.00", amount: "100.00" }),
      ],
    };
    const positions = buildPositions(data, "acc-1", "2024-03-01");
    expect(positions).toHaveLength(1);
    expect(positions[0].quantity).toBe("10");
  });
});