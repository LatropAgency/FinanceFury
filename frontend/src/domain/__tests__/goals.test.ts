/**
 * Tests for goals.ts (savings-goal projections, Phase 4).
 * Pure scalar math — decimal-string contract via pyStr; month labels use
 * index arithmetic (year×12+month), no Date objects.
 */
import { describe, it, expect } from "vitest";
import type { AccountRecord, FxRateRecord, OperationRecord } from "../../db/records";
import type { ReadData } from "../readData";
import {
  GOAL_SCENARIOS,
  convertGoalAmount,
  goalBaselines,
  goalOnTrack,
  projectGoal,
  roundGoalMoney,
  type GoalProjectionInput,
} from "../goals";

function input(partial: Partial<GoalProjectionInput>): GoalProjectionInput {
  return {
    capital: "0",
    annualDividend: "0",
    monthlyTopup: "0",
    targetDate: "2026-12-01",
    asOf: "2026-01-15",
    ...partial,
  };
}

describe("projectGoal", () => {
  it("orders scenarios topup/flat/reinvest", () => {
    expect(GOAL_SCENARIOS).toEqual(["topup", "flat", "reinvest"]);
  });

  it("counts whole months between asOf and target, includes today's point", () => {
    const out = projectGoal(input({ targetDate: "2026-04-01" }));
    expect(out.monthsToTarget).toBe(3);
    expect(out.points).toHaveLength(4); // today + 3 months
    expect(out.points.map((p) => p.month)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
  });

  it("rolls December into the next year", () => {
    const out = projectGoal(input({ asOf: "2026-12-15", targetDate: "2027-02-01" }));
    expect(out.points.map((p) => p.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("a past/target-this-month date yields a single today-level point", () => {
    const out = projectGoal(input({ asOf: "2026-05-01", targetDate: "2026-01-01" }));
    expect(out.monthsToTarget).toBe(0);
    expect(out.points).toHaveLength(1);
    expect(out.points[0]!.month).toBe("2026-05");
  });

  it("flat keeps capital and income frozen at today's levels", () => {
    const out = projectGoal(input({ capital: "100", annualDividend: "12" }));
    for (const p of out.points) {
      expect(p.capital.flat).toBe("100");
      expect(p.income.flat).toBe("12");
    }
  });

  it("topup adds the contribution plus one month of reinvested income", () => {
    // C1 = 100 + 0 + 12/12 = 101; C2 = 101 + 12×101/100/12 = 102.01 (compounding).
    const out = projectGoal(input({ capital: "100", annualDividend: "12", monthlyTopup: "0" }));
    expect(out.points[1]!.capital.topup).toBe("101");
    expect(out.points[2]!.capital.topup).toBe("102.01");
  });

  it("reinvest compounds dividends only (no contribution)", () => {
    const out = projectGoal(input({ capital: "100", annualDividend: "12" }));
    expect(out.points[1]!.capital.reinvest).toBe("101");
    expect(out.points[2]!.capital.reinvest).toBe("102.01");
  });

  it("top-up-only growth is linear when dividends are zero", () => {
    const out = projectGoal(input({ capital: "100", monthlyTopup: "50" }));
    expect(out.points.slice(0, 3).map((p) => p.capital.topup)).toEqual(["100", "150", "200"]);
  });

  it("income scales with capital: D × cap / C0", () => {
    const out = projectGoal(input({ capital: "100", annualDividend: "12" }));
    expect(out.points[1]!.income.topup).toBe("12.12");
    expect(out.points[1]!.income.reinvest).toBe("12.12");
  });

  it("guards a zero/negative capital base: income stays at the forecast", () => {
    // C0 = 0 → the scaling ratio is undefined; pyDiv would throw.
    const out = projectGoal(input({ capital: "0", annualDividend: "120", monthlyTopup: "10" }));
    expect(out.points[1]!.capital.topup).toBe("20"); // 0 + 10 + 120/12
    expect(out.points[1]!.income.topup).toBe("120");
    expect(out.points[1]!.income.reinvest).toBe("120");
  });
});

describe("goalOnTrack", () => {
  it("capital metric compares the last projected capital", () => {
    const out = projectGoal(input({ capital: "100", monthlyTopup: "50" }));
    // 11 months to 2026-12: 100 + 50×11 = 650.
    expect(goalOnTrack(out, "topup", "capital", "650")).toBe(true);
    expect(goalOnTrack(out, "topup", "capital", "651")).toBe(false);
  });

  it("dividends metric compares the last projected income", () => {
    const out = projectGoal(input({ capital: "100", annualDividend: "12" }));
    expect(goalOnTrack(out, "flat", "dividends", "12")).toBe(true);
    expect(goalOnTrack(out, "flat", "dividends", "12.01")).toBe(false);
    expect(goalOnTrack(out, "reinvest", "dividends", "13")).toBe(true); // income grew past 12
  });

  it("an empty projection is never on track", () => {
    const out = projectGoal(input({ capital: "100" }));
    out.points = [];
    expect(goalOnTrack(out, "flat", "capital", "0")).toBe(false);
  });
});

describe("convertGoalAmount", () => {
  const AS_OF = "2026-06-01";
  const usdRate: FxRateRecord = {
    id: "fx-usd",
    currency: "USD",
    date: "2026-05-01",
    rub_per_unit: "90",
    source: "cbr",
    local_updated_at: "2026-05-01T00:00:00Z",
  };

  it("same currency is identity", () => {
    expect(convertGoalAmount("1200", "RUB", [], "RUB", AS_OF)).toBe("1200");
  });

  it("converts RUB into the target currency at the rate", () => {
    expect(convertGoalAmount("9000", "RUB", [usdRate], "USD", AS_OF)).toBe("100");
  });

  it("converts the target currency into RUB at the rate", () => {
    expect(convertGoalAmount("100", "USD", [usdRate], "RUB", AS_OF)).toBe("9000");
  });

  it("legacy rows without a currency read as RUB", () => {
    expect(convertGoalAmount("9000", undefined, [usdRate], "USD", AS_OF)).toBe("100");
  });

  it("a missing rate yields zero (convertAmount contract)", () => {
    expect(convertGoalAmount("1200", "RUB", [], "USD", AS_OF)).toBe("0");
  });
});

describe("roundGoalMoney", () => {
  it("trims full-precision conversion results to money precision", () => {
    expect(roundGoalMoney("1442.110095491723489810290417")).toBe("1442.11");
  });

  it("rewrites exponent notation as plain decimals", () => {
    expect(roundGoalMoney("0E+4")).toBe("0");
    expect(roundGoalMoney("1.5E+3")).toBe("1500");
  });

  it("keeps already-clean values and empty strings", () => {
    expect(roundGoalMoney("100")).toBe("100");
    expect(roundGoalMoney("1442.11")).toBe("1442.11");
    expect(roundGoalMoney("")).toBe("");
  });

  it("returns unparseable text unchanged (the form gate rejects it)", () => {
    expect(roundGoalMoney("abc")).toBe("abc");
    expect(roundGoalMoney("NaN")).toBe("NaN");
  });
});

describe("goalBaselines", () => {
  function account(id: string): AccountRecord {
    return {
      id,
      name: id,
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

  function deposit(accountId: string, amount: string): OperationRecord {
    return {
      id: `op-${accountId}-${amount}`,
      account_id: accountId,
      op_time: null,
      seq: 0,
      instrument_id: null,
      quantity: null,
      price: null,
      amount,
      currency: "RUB",
      dividend_gross: null,
      tax: null,
      comment: null,
      source: "manual",
      source_hash: null,
      import_batch_id: null,
      created_at: "2024-01-01",
      local_updated_at: "2024-01-01",
      op_date: "2024-01-01",
      type: "deposit",
    };
  }

  const d: ReadData = {
    accounts: [account("acc-1"), account("acc-2")],
    instruments: [],
    operations: [deposit("acc-1", "1000"), deposit("acc-2", "500")],
    prices: [],
    fxRates: [],
    balances: [],
  };
  const AS_OF = "2024-06-01";

  it("scopes capital to the goal account and marks it scoped", () => {
    const out = goalBaselines(d, "acc-1", AS_OF, "RUB");
    expect(out.scoped).toBe(true);
    expect(out.capital).toBe("1000");
  });

  it("legacy rows without an account fall back to total capital", () => {
    const out = goalBaselines(d, undefined, AS_OF, "RUB");
    expect(out.scoped).toBe(false);
    expect(out.capital).toBe("1500");
  });

  it("a deleted/unknown account id also falls back to total capital", () => {
    const out = goalBaselines(d, "acc-gone", AS_OF, "RUB");
    expect(out.scoped).toBe(false);
    expect(out.capital).toBe("1500");
  });
});