/**
 * Tests for goals.ts (savings-goal projections, Phase 4).
 * Pure scalar math — decimal-string contract via pyStr; month labels use
 * index arithmetic (year×12+month), no Date objects.
 */
import { describe, it, expect } from "vitest";
import {
  GOAL_SCENARIOS,
  goalOnTrack,
  projectGoal,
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