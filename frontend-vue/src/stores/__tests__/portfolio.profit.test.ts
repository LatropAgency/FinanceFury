/**
 * Profit stat-card definition, pinned end-to-end through the store:
 * profit = current value − net deposits, where current value = market value
 * + cash (money on balance counts) and net deposits = deposits − withdrawals.
 * Dividends are income, not deposits — they lift the value but never the
 * deposit base.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";

import { db } from "@core/db/schema";
import type {
  AccountRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
} from "@core/db/records";
import { useDataStore } from "@/stores/data";
import { usePortfolioStore } from "@/stores/portfolio";

function account(): AccountRecord {
  return {
    id: "acc-1",
    name: "acc-1",
    kind: "broker",
    currency: "RUB",
    include_in_capital: true,
    haircut_pct: "0",
    note: null,
    formula: null,
    parent_id: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
  };
}

function instrument(): InstrumentRecord {
  return {
    id: "SBER",
    ticker: "SBER",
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

function op(
  partial: Partial<OperationRecord> & Pick<OperationRecord, "op_date" | "type">,
): OperationRecord {
  return {
    id: `op-${partial.op_date}-${partial.type}`,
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

function price(value: string): PriceRecord {
  return {
    id: `price-${value}`,
    instrument_id: "SBER",
    date: "2024-01-03",
    price: value,
    source: "manual",
    local_updated_at: "2024-01-01",
  };
}

/** deposit 10000 → buy 10@100 (cash 9000) → dividend +300 → withdrawal 2000. */
const OPS: OperationRecord[] = [
  op({ op_date: "2024-01-01", type: "deposit", amount: "10000" }),
  op({
    op_date: "2024-01-02",
    type: "buy",
    instrument_id: "SBER",
    quantity: "10",
    price: "100",
    amount: "1000",
  }),
  op({ op_date: "2024-06-01", type: "dividend", amount: "300" }),
  op({ op_date: "2024-07-01", type: "withdrawal", amount: "2000" }),
];

async function seed(sberPrice: string): Promise<void> {
  await db.accounts.put(account());
  await db.instruments.put(instrument());
  await db.operations.bulkPut(OPS);
  await db.prices.put(price(sberPrice));
  await useDataStore().loadAll();
}

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all([
    db.accounts.clear(),
    db.instruments.clear(),
    db.operations.clear(),
    db.prices.clear(),
    db.meta.clear(),
  ]);
});

describe("portfolio profit = value − net deposits", () => {
  it("includes cash on balance; dividends are not deposits", async () => {
    await seed("150");
    const portfolio = usePortfolioStore();
    // cash = 10000 − 1000 + 300 − 2000; MV = 10 × 150
    expect(portfolio.totals.cash).toBe("7300");
    expect(portfolio.totals.market_value).toBe("1500");
    expect(portfolio.totals.equity).toBe("8800");
    expect(portfolio.totals.deposits).toBe("10000");
    expect(portfolio.totals.withdrawals).toBe("2000");
    // 8800 − (10000 − 2000) = 800
    expect(portfolio.profit).toBe("800");
  });

  it("goes negative when the value drops below net deposits", async () => {
    await seed("50");
    const portfolio = usePortfolioStore();
    expect(portfolio.totals.equity).toBe("7800");
    expect(portfolio.profit).toBe("-200");
  });

  it("profit history timeline ends at the stat-card profit", async () => {
    await seed("150");
    const portfolio = usePortfolioStore();
    const history = portfolio.profitHistory;
    expect(history.length).toBeGreaterThan(1);
    const last = history.at(-1)!;
    // Final point = stat card at asOf (dates ascending, asOf last).
    expect(last.profit).toBe(portfolio.profit);
    expect(last.netDeposits).toBe("8000"); // deposits 10000 − withdrawals 2000
    // The dividend day lifts profit; the withdrawal day does not (net deposits drop too).
    expect(history.find((p) => p.date === "2024-06-01")?.profit).toBe("800");
    expect(history.find((p) => p.date === "2024-07-01")?.profit).toBe("800");
  });
});