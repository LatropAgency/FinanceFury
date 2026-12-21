/**
 * Tests for buildCapitalHistory's `everyDay` opt-in (the Vue app passes it;
 * the default stays stepwise for backend parity — pinned by the fixture tests
 * in readmodel.fixtures.test.ts).
 *
 * Only the opt-in delta is verified here: with `everyDay` every spine day is
 * recomputed at that day's price/FX, so between-event movement shows on the
 * chart line instead of being forward-filled.
 */
import { describe, it, expect } from "vitest";
import type {
  AccountRecord,
  BalanceSnapshotRecord,
  FxRateRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
} from "../../db/records";
import type { ReadData } from "../readData";
import { buildCapitalHistory } from "../capital";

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
  nextId += 1;
  return {
    id: `fx-${currency}-${date}-${nextId}`,
    currency,
    date,
    rub_per_unit: rubPerUnit,
    source: "manual",
    local_updated_at: "2024-01-01",
  };
}

function balance(accountId: string, date: string, amount: string): BalanceSnapshotRecord {
  nextId += 1;
  return {
    id: `bal-${nextId}`,
    account_id: accountId,
    date,
    amount,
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

const SPINE = ["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-04"];

describe("buildCapitalHistory — everyDay opt-in", () => {
  it("recomputes price movement between events with everyDay", () => {
    const d = data({
      accounts: [account({ id: "acc-1", currency: "RUB" })],
      instruments: [instrument({ id: "SBER", ticker: "SBER" })],
      operations: [
        op({ op_date: "2025-01-01", type: "deposit", amount: "2000" }),
        op({ op_date: "2025-01-01", type: "buy", instrument_id: "SBER", quantity: "10", price: "100", amount: "1000" }),
      ],
      prices: [
        price("SBER", "2025-01-01", "100"),
        price("SBER", "2025-01-03", "110"),
      ],
    });

    // Stepwise (default): change days = {01-01, 01-04}; 01-02/01-03 forward-fill
    // the 01-01 value: 2000 − 1000 + 10×100 = 2000.
    const stepwise = buildCapitalHistory(d, SPINE, "RUB");
    expect(stepwise.map((p) => p.total)).toEqual(["2000", "2000", "2000", "2100"]);

    // everyDay: 01-03 recomputes at the new price → 1000 + 10×110 = 2100.
    const every = buildCapitalHistory(d, SPINE, "RUB", { everyDay: true });
    expect(every.map((p) => p.total)).toEqual(["2000", "2000", "2100", "2100"]);
  });

  it("recomputes FX movement between events with everyDay", () => {
    const d = data({
      accounts: [account({ id: "acc-2", kind: "cash", currency: "USD" })],
      balances: [balance("acc-2", "2025-01-01", "100")],
      fxRates: [fx("USD", "2025-01-01", "90"), fx("USD", "2025-01-03", "95")],
    });

    // Stepwise: only 01-04 (last) recomputes → 100×95 = 9500; middle days keep 90.
    const stepwise = buildCapitalHistory(d, SPINE, "RUB");
    expect(stepwise.map((p) => p.total)).toEqual(["9000", "9000", "9000", "9500"]);

    // everyDay: 01-03 already picks up the new rate.
    const every = buildCapitalHistory(d, SPINE, "RUB", { everyDay: true });
    expect(every.map((p) => p.total)).toEqual(["9000", "9000", "9500", "9500"]);
  });
});