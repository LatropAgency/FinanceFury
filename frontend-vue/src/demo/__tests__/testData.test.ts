/**
 * Pins the hand-computed numbers of the demo dataset (../testData.ts) against
 * the domain builders — the same numbers a user clicks through in the app.
 * Also proves the Dexie loader/clear are id-scoped (real rows untouched).
 */
import { describe, it, expect } from "vitest";
import { db } from "@core/db/schema";
import { pyDecimal, pyCmp } from "@core/domain/decimal";
import {
  buildSummary,
  buildPositions,
  buildIncome,
  buildRealized,
  type PositionOut,
} from "@core/domain/portfolio";
import { buildCapitalSummary } from "@core/domain/capital";
import { projectGoal, goalOnTrack } from "@core/domain/goals";
import {
  buildTestData,
  loadTestData,
  clearTestData,
  testAccounts,
  testOperations,
  TEST_AS_OF,
} from "../testData";

const BRUB = "test-acc-brub";
const BRUSD = "test-acc-brusd";

/** Decimal-value equality (scale-insensitive, like Python Decimal ==). */
const decEq = (actual: string | null | undefined, expected: string) =>
  expect(actual != null && pyCmp(pyDecimal(actual), pyDecimal(expected)) === 0).toBe(true);

const posOf = (rows: PositionOut[], ticker: string): PositionOut => {
  const row = rows.find((p) => p.ticker === ticker);
  if (!row) throw new Error(`position ${ticker} not found`);
  return row;
};

describe("demo dataset — broker RUB ledger", () => {
  it("buildSummary: cash, equity, flows, identity and missing prices", () => {
    const data = buildTestData();
    const s = buildSummary(data, BRUB, TEST_AS_OF, "RUB");
    // cash = 50000 dep − 44500 buys + 19300 sells + 1120 div − 100 fee − 500 tax
    decEq(s.cash, "25320");
    // 40×310 + 50×160 + 40×240 + 6×50 (TOLD sold out, TNP unpriced)
    decEq(s.market_value, "30300");
    decEq(s.equity, "55620");
    decEq(s.deposits, "50000");
    decEq(s.withdrawals, "0");
    decEq(s.dividends, "1120"); // net received, tax tracked separately
    decEq(s.fees, "-100"); // signed
    decEq(s.taxes, "-780"); // cash tax 500 + withheld 280, signed
    // 40×(300−250) + 10×(90−100) + 20×(320−250)
    decEq(s.realized, "3300");
    // 2400 + 500 − 400 + 300
    decEq(s.unrealized, "2800");
    decEq(s.remaining_cost, "28500"); // 10000 + 7500 + 10000 + 1000
    // Identity residual = the TNP gap (cost 1000, no price) → −1000
    decEq(s.identity, "-1000");
    expect(s.missing_prices).toEqual(["TNP"]);
    expect(Number.isFinite(s.xirr ?? NaN)).toBe(true);
  });

  it("buildPositions: avg cost, corp actions, sold-out and missing price", () => {
    const data = buildTestData();
    const rows = buildPositions(data, BRUB, TEST_AS_OF);

    // Partial sells: avg stays 250, realized accumulates across both sells
    const sber = posOf(rows, "TSBER");
    decEq(sber.quantity, "40");
    decEq(sber.average_price, "250");
    decEq(sber.cost, "10000");
    decEq(sber.price, "310");
    decEq(sber.market_value, "12400");
    decEq(sber.unrealized, "2400");
    decEq(sber.realized, "3400");
    decEq(sber.dividends, "1120");
    expect(sber.missing_price).toBe(false);

    const gazp = posOf(rows, "TGAZP");
    decEq(gazp.quantity, "50");
    decEq(gazp.average_price, "150");
    decEq(gazp.market_value, "8000");
    decEq(gazp.unrealized, "500");

    // 1:2 split: qty 20→40, avg 500→250, cost unchanged
    const sp = posOf(rows, "TSP");
    decEq(sp.quantity, "40");
    decEq(sp.average_price, "250");
    decEq(sp.cost, "10000");
    decEq(sp.market_value, "9600");
    decEq(sp.unrealized, "-400");

    // Spinoff child at zero cost, then merge −4 of 10 → 6 shares
    const spn = posOf(rows, "TSPN");
    decEq(spn.quantity, "6");
    decEq(spn.average_price, "0");
    decEq(spn.cost, "0");
    decEq(spn.market_value, "300");
    decEq(spn.unrealized, "300");

    // Bought, never priced → missing_price, no market value
    const np = posOf(rows, "TNP");
    decEq(np.quantity, "5");
    decEq(np.average_price, "200");
    expect(np.price).toBeNull();
    expect(np.market_value).toBeNull();
    expect(np.unrealized).toBeNull();
    expect(np.missing_price).toBe(true);

    // Sold-out position hidden by default, shown with qty 0 under showSold
    expect(rows.some((p) => p.ticker === "TOLD")).toBe(false);
    const sold = posOf(buildPositions(data, BRUB, TEST_AS_OF, { showSold: true }), "TOLD");
    decEq(sold.quantity, "0");
    decEq(sold.cost, "0");
  });

  it("buildIncome / buildRealized: per-ticker income and trade list", () => {
    const data = buildTestData();
    const income = buildIncome(data, BRUB, TEST_AS_OF, { group: "ticker" });
    const sber = income.find((i) => i.key === "TSBER");
    expect(sber).toBeDefined();
    decEq(sber!.dividends, "1120");
    decEq(sber!.realized, "3400");
    const old = income.find((i) => i.key === "TOLD");
    expect(old).toBeDefined();
    decEq(old!.realized, "-100");

    const trades = buildRealized(data, BRUB, TEST_AS_OF);
    expect(trades).toHaveLength(3);
    decEq(trades[0].realized, "2000"); // TSBER 40×(300−250)
    decEq(trades[1].realized, "-100"); // TOLD loss
    decEq(trades[2].realized, "1400"); // TSBER 20×(320−250)
    decEq(trades[2].avg_cost, "250");
  });
});

describe("demo dataset — broker USD (FX conversion)", () => {
  it("buildSummary: native USD and RUB reporting at rate 95", () => {
    const data = buildTestData();
    const native = buildSummary(data, BRUSD, TEST_AS_OF, "USD");
    decEq(native.cash, "-1000");
    decEq(native.market_value, "1100"); // 10 × 110
    decEq(native.equity, "100");

    const rub = buildSummary(data, BRUSD, TEST_AS_OF, "RUB");
    decEq(rub.cash, "-95000");
    decEq(rub.market_value, "104500");
    decEq(rub.equity, "9500");
  });
});

describe("demo dataset — capital summary", () => {
  it("buildCapitalSummary: all six leaves, haircut, crypto route, formula, excluded account", () => {
    const data = buildTestData();
    const sum = buildCapitalSummary(data, TEST_AS_OF, "RUB");

    // Hidden account never appears
    expect(sum.components.some((c) => c.account_id === "test-acc-hidden")).toBe(false);
    expect(sum.components).toHaveLength(6);

    const byId = (id: string) => {
      const c = sum.components.find((x) => x.account_id === id);
      if (!c) throw new Error(`component ${id} not found`);
      return c;
    };

    // Broker RUB equity straight through
    decEq(byId(BRUB).amount_reporting, "55620");
    // Broker USD: native 100 USD → ×95
    decEq(byId(BRUSD).amount_native, "100");
    decEq(byId(BRUSD).amount_reporting, "9500");
    // Bank: latest balance snapshot
    decEq(byId("test-acc-bank").amount_native, "550000");
    // Crypto: 0.5 TSTC × 95000 (TSTC-USDT) = 47500 USDT→USD × 95
    decEq(byId("test-acc-crypto").amount_native, "0.5");
    decEq(byId("test-acc-crypto").amount_reporting, "4512500");
    // Payable: −25000 × (1 − 0.2) = −20000, sign kept negative
    decEq(byId("test-acc-payable").amount_native, "-20000");
    decEq(byId("test-acc-payable").haircut_pct, "0.2");
    // Formula account
    decEq(byId("test-acc-formula").amount_native, "11000");

    // 55620 + 9500 + 550000 + 4512500 − 20000 + 11000
    decEq(sum.total, "5118620");
    decEq(sum.by_kind.broker ?? "0", "65120");
    decEq(sum.by_kind.bank ?? "0", "561000");
    decEq(sum.by_kind.crypto ?? "0", "4512500");
    decEq(sum.by_kind.payable ?? "0", "-20000");
  });

  it("buildCapitalSummary skipFormulas drops the formula account", () => {
    const data = buildTestData();
    const sum = buildCapitalSummary(data, TEST_AS_OF, "RUB", { skipFormulas: true });
    expect(sum.components.some((c) => c.account_id === "test-acc-formula")).toBe(false);
    decEq(sum.total, "5107620");
  });
});

describe("demo dataset — goals", () => {
  it("capital goal projects 12 monthly top-up points", () => {
    const data = buildTestData();
    const sum = buildCapitalSummary(data, TEST_AS_OF, "RUB");
    const projection = projectGoal({
      capital: sum.total,
      annualDividend: "0",
      monthlyTopup: "50000",
      targetDate: "2027-12-01",
      asOf: TEST_AS_OF,
    });
    expect(projection.monthsToTarget).toBe(12);
    expect(projection.points).toHaveLength(13);
    const last = projection.points[projection.points.length - 1];
    decEq(last.capital.topup, "5718620"); // 5118620 + 12×50000 (no income)
    decEq(last.capital.flat, "5118620");
    expect(goalOnTrack(projection, "topup", "capital", "5718620")).toBe(true);
    expect(goalOnTrack(projection, "flat", "capital", "5718620")).toBe(false);
  });

  it("past-due goal collapses to a single point", () => {
    const projection = projectGoal({
      capital: "100",
      annualDividend: "0",
      monthlyTopup: "0",
      targetDate: "2026-01-01", // before as-of
      asOf: TEST_AS_OF,
    });
    expect(projection.monthsToTarget).toBe(0);
    expect(projection.points).toHaveLength(1);
    expect(goalOnTrack(projection, "topup", "dividends", "20000")).toBe(false);
  });
});

describe("demo dataset — Dexie load/clear", () => {
  it("loadTestData is idempotent; clearTestData leaves non-test rows untouched", async () => {
    const accountIds = testAccounts.map((a) => a.id);
    const opIds = testOperations.map((o) => o.id);

    // Sentinel row with a non-test id — must survive clearTestData.
    await db.accounts.put({ ...testAccounts[0], id: "sentinel-not-test", name: "sentinel" });

    try {
      await loadTestData();
      await loadTestData(); // idempotent bulkPut
      expect(await db.accounts.where("id").anyOf(accountIds).count()).toBe(accountIds.length);
      expect(await db.operations.where("id").anyOf(opIds).count()).toBe(opIds.length);

      await clearTestData();
      expect(await db.accounts.where("id").anyOf(accountIds).count()).toBe(0);
      expect(await db.operations.where("id").anyOf(opIds).count()).toBe(0);
      expect(await db.accounts.get("sentinel-not-test")).toBeDefined();
    } finally {
      await db.accounts.delete("sentinel-not-test");
    }
  });
});