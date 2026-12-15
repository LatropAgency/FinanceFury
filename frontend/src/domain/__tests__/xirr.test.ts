/**
 * Python-parity tests for xirr.ts.
 *
 * Expected rates were captured from the real backend
 * app.services.xirr.xirr (backend/.venv, doubles — identical IEEE-754 op
 * order, so agreement to 12 decimals is the parity contract).
 */
import { describe, it, expect } from "vitest";
import { xirr, type XirrFlow } from "../xirr";

describe("xirr — parity with Python", () => {
  it("two flows (single-year)", () => {
    const flows: XirrFlow[] = [
      { date: "2024-01-01", amount: -1000 },
      { date: "2025-01-01", amount: 1100 },
    ];
    expect(xirr(flows)).toBeCloseTo(0.09971358593414112, 12);
  });

  it("classic multi-flow case", () => {
    const flows: XirrFlow[] = [
      { date: "2020-01-01", amount: -1000 },
      { date: "2021-01-01", amount: 100 },
      { date: "2022-01-01", amount: 150 },
      { date: "2023-01-01", amount: 200 },
      { date: "2024-06-15", amount: 8000 },
    ];
    expect(xirr(flows)).toBeCloseTo(0.6574066359647963, 12);
  });

  it("leap-year span uses 365-day years", () => {
    const flows: XirrFlow[] = [
      { date: "2024-01-01", amount: -1000 },
      { date: "2024-12-31", amount: 1050 },
    ];
    expect(xirr(flows)).toBeCloseTo(0.05, 12);
  });

  it("irregular dates", () => {
    const flows: XirrFlow[] = [
      { date: "2022-03-15", amount: -50000 },
      { date: "2022-09-01", amount: 12000 },
      { date: "2023-04-10", amount: 15000 },
      { date: "2024-01-05", amount: 28000 },
    ];
    expect(xirr(flows)).toBeCloseTo(0.07578359839802715, 12);
  });

  it("unsorted input is normalized by date (stable)", () => {
    const sorted: XirrFlow[] = [
      { date: "2020-01-01", amount: -1000 },
      { date: "2021-01-01", amount: 100 },
      { date: "2022-01-01", amount: 150 },
      { date: "2023-01-01", amount: 200 },
      { date: "2024-06-15", amount: 8000 },
    ];
    const shuffled: XirrFlow[] = [sorted[3], sorted[0], sorted[4], sorted[1], sorted[2]];
    expect(xirr(shuffled)).toBe(xirr(sorted));
  });

  it("returns null without a sign change", () => {
    expect(xirr([{ date: "2024-01-01", amount: 100 }, { date: "2024-06-01", amount: 50 }])).toBeNull();
    expect(xirr([{ date: "2024-01-01", amount: -100 }, { date: "2024-06-01", amount: -50 }])).toBeNull();
  });

  it("returns null for fewer than 2 flows", () => {
    expect(xirr([])).toBeNull();
    expect(xirr([{ date: "2024-01-01", amount: -1000 }])).toBeNull();
  });

  it("returns null for all-zero flows", () => {
    expect(
      xirr([
        { date: "2024-01-01", amount: 0 },
        { date: "2024-06-01", amount: 0 },
      ]),
    ).toBeNull();
  });
});