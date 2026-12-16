/**
 * Phase-2 bond schedule tests — pure parser only (no network, no Dexie).
 * Column layouts mirror live ISS bondization payloads.
 */
import { describe, expect, it } from "vitest";
import { parseBondization } from "../dividends";

// Verified live: coupons columns
// ['isin','name','issuevalue','coupondate','recorddate','startdate','initialfacevalue',
//  'facevalue','faceunit','value','valueprc','value_rub','secid','primary_boardid']
const COUPON_COLS = [
  "isin", "name", "issuevalue", "coupondate", "recorddate", "startdate",
  "initialfacevalue", "facevalue", "faceunit", "value", "valueprc", "value_rub",
  "secid", "primary_boardid",
];

// Verified live: amortizations columns
// ['isin','name','issuevalue','amortdate','facevalue','initialfacevalue','faceunit',
//  'valueprc','value','value_rub','data_source','secid','primary_boardid']
const AMORT_COLS = [
  "isin", "name", "issuevalue", "amortdate", "facevalue", "initialfacevalue",
  "faceunit", "valueprc", "value", "value_rub", "data_source", "secid",
  "primary_boardid",
];

function couponRow(date: string, value: unknown, facevalue: unknown, valueprc: unknown, faceunit: unknown = "RUB"): unknown[] {
  return ["SU26207RMFS9", "ОФЗ 26207", 1000, date, "2026-03-08", "2025-09-17", 1000, facevalue, faceunit, value, valueprc, 0, "SU26207RMFS9", "TQBR"];
}

function amortRow(date: string, facevalue: unknown, valueprc: unknown, value: unknown, dataSource: string): unknown[] {
  return ["SU26207RMFS9", "ОФЗ 26207", 1000, date, facevalue, 1000, "RUB", valueprc, value, 0, dataSource, "SU26207RMFS9", "TQBR"];
}

describe("parseBondization", () => {
  it("parses coupon rows with value > 0", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [couponRow("2026-03-10", 45.5, 1000, 4.55)] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res.known).toBe(true);
    expect(res.events).toEqual([
      { date: "2026-03-10", kind: "coupon", amount: "45.5", currency: "RUB", face_pct: "0" },
    ]);
  });

  it("keeps string numerics exact and falls back to facevalue × valueprc / 100", () => {
    // value 0 → facevalue 1000 × valueprc 3.25 / 100 = 32.50 (Python str() scale preserved)
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [couponRow("2026-03-10", 0, 1000, "3.25")] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res.events[0]?.amount).toBe("32.50");
  });

  it("treats empty value cells as zero and applies the fallback", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [couponRow("2026-03-10", "", 1000, 4.5)] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res.events[0]?.amount).toBe("45.0");
  });

  it("yields zero amount when value and face-value fraction are both absent", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [couponRow("2026-03-10", 0, 0, 0)] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res.events[0]?.amount).toBe("0");
  });

  it("maps maturity rows to redemption with face_pct from valueprc", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [] },
      amortizations: {
        columns: AMORT_COLS,
        // Live SU26207RMFS9 maturity row: data_source='maturity', valueprc=100, value=1000.
        data: [amortRow("2038-06-10", 1000, 100, 1000, "maturity")],
      },
    });
    expect(res.known).toBe(true);
    expect(res.events).toEqual([
      { date: "2038-06-10", kind: "redemption", amount: "1000", currency: "RUB", face_pct: "100" },
    ]);
  });

  it("keeps non-maturity amortizations and applies the fallback when value=0", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [] },
      amortizations: {
        columns: AMORT_COLS,
        data: [amortRow("2025-09-17", 1000, 10, 0, "amortization")],
      },
    });
    expect(res.events).toEqual([
      { date: "2025-09-17", kind: "amortization", amount: "100", currency: "RUB", face_pct: "10" },
    ]);
  });

  it("skips 0000-00-00 dates but still marks the payload known", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [couponRow("0000-00-00", 45.5, 1000, 4.55)] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res.known).toBe(true);
    expect(res.events).toEqual([]);
  });

  it("sorts mixed events by date", () => {
    const res = parseBondization({
      coupons: {
        columns: COUPON_COLS,
        data: [couponRow("2026-09-10", 45.5, 1000, 4.55), couponRow("2026-03-10", 45.5, 1000, 4.55)],
      },
      amortizations: {
        columns: AMORT_COLS,
        data: [amortRow("2025-09-17", 1000, 10, 0, "amortization")],
      },
    });
    expect(res.events.map((e) => e.date)).toEqual(["2025-09-17", "2026-03-10", "2026-09-10"]);
  });

  it("reports unknown for empty blocks (stocks) — known=false, no events", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res).toEqual({ events: [], known: false });
  });

  it("tolerates null, HTML stubs and malformed bodies without throwing", () => {
    for (const body of [null, undefined, "<html>stub</html>", {}, { coupons: "nonsense" }]) {
      expect(parseBondization(body)).toEqual({ events: [], known: false });
    }
  });

  it("defaults the currency to RUB when faceunit is missing", () => {
    const res = parseBondization({
      coupons: { columns: COUPON_COLS, data: [couponRow("2026-03-10", 45.5, 1000, 4.55, null)] },
      amortizations: { columns: AMORT_COLS, data: [] },
    });
    expect(res.events[0]?.currency).toBe("RUB");
  });
});