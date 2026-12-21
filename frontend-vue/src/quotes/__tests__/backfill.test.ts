/**
 * Backfill planning, record building, and fetch routing — pure logic plus the
 * upstream dispatch (stubbed fetch; no proxy configured in tests → direct URLs).
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  planBackfill,
  buildBackfillRecords,
  fetchTargetHistory,
  BACKFILL_TOLERANCE_DAYS,
} from "../backfill";
import type { PriceRecord } from "@core/db/records";

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

const price = (instrument_id: string, date: string): PriceRecord => ({
  id: `x:${instrument_id}:${date}`,
  instrument_id,
  date,
  price: "100",
  source: "moex",
  local_updated_at: "t",
});

describe("planBackfill", () => {
  const targets = [
    { ticker: "SBER", instrumentId: "i-sber" },
    { ticker: "BTC-USDT", instrumentId: "i-btc" },
  ];

  it("returns [] when the window has not started (first event in the future)", () => {
    expect(planBackfill(targets, [], "2027-01-01", "2026-12-21")).toEqual([]);
  });

  it("includes instruments with no price rows, stamped with the window range", () => {
    const items = planBackfill(targets, [], "2024-09-09", "2026-12-21");
    expect(items.map((i) => i.target.instrumentId)).toEqual(["i-sber", "i-btc"]);
    expect(items[0]!.from).toBe("2024-09-09");
    expect(items[0]!.to).toBe("2026-12-21");
  });

  it("skips instruments covered at both ends of the window", () => {
    // firstEvent 2024-09-09 + 7d tolerance → head cutoff 2024-09-16;
    // today 2026-12-21 − 7d → tail cutoff 2026-12-14.
    const prices = [
      price("i-sber", "2024-09-10"), // head covered
      price("i-sber", "2026-12-20"), // tail covered
      // i-btc has no rows → needs backfill
    ];
    const items = planBackfill(targets, prices, "2024-09-09", "2026-12-21");
    expect(items.map((i) => i.target.instrumentId)).toEqual(["i-btc"]);
  });

  it("re-fetches instruments whose earliest row is past the tolerance", () => {
    const prices = [
      price("i-sber", "2024-09-17"), // > 2024-09-16 → head uncovered
      price("i-sber", "2026-12-20"),
    ];
    const items = planBackfill(targets, prices, "2024-09-09", "2026-12-21");
    expect(items.map((i) => i.target.instrumentId)).toEqual(["i-sber", "i-btc"]);
    expect(items[0]!.from).toBe("2024-09-09"); // head uncovered → full window
  });

  it("ignores manual rows when judging coverage (they price a single day only)", () => {
    const manual: PriceRecord = { ...price("i-sber", "2024-09-10"), source: "manual" };
    // Within tolerance, but a manual row cannot establish window coverage →
    // i-sber still needs the auto backfill (buildBackfillRecords keeps the
    // manual date untouched).
    const items = planBackfill(targets, [manual], "2024-09-09", "2026-12-21");
    expect(items.map((i) => i.target.instrumentId)).toEqual(["i-sber", "i-btc"]);
  });

  it("treats the head tolerance boundary as covered, one day past as uncovered", () => {
    const boundary = `2024-09-${String(9 + BACKFILL_TOLERANCE_DAYS).padStart(2, "0")}`; // 2024-09-16
    const single = [{ ticker: "SBER", instrumentId: "i-sber" }];
    const recent = price("i-sber", "2026-12-20"); // tail covered, isolates the head gate
    expect(
      planBackfill(single, [price("i-sber", boundary), recent], "2024-09-09", "2026-12-21"),
    ).toEqual([]);
    expect(
      planBackfill(single, [price("i-sber", "2024-09-17"), recent], "2024-09-09", "2026-12-21"),
    ).toHaveLength(1);
  });

  it("fetches only the missing tail when the head is covered", () => {
    // Head covered (2024-09-10), but history stops 2026-12-10 < tail cutoff
    // 2026-12-14 → fetch [2026-12-11, today] instead of the full window.
    const single = [{ ticker: "SBER", instrumentId: "i-sber" }];
    const items = planBackfill(
      single,
      [price("i-sber", "2024-09-10"), price("i-sber", "2026-12-10")],
      "2024-09-09",
      "2026-12-21",
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.from).toBe("2026-12-11");
    expect(items[0]!.to).toBe("2026-12-21");
  });

  it("treats the tail tolerance boundary as covered, one day past as a gap", () => {
    const single = [{ ticker: "SBER", instrumentId: "i-sber" }];
    const head = price("i-sber", "2024-09-10");
    // latest = today − 7 → covered; latest = today − 8 → gap from today − 7.
    expect(
      planBackfill(single, [head, price("i-sber", "2026-12-14")], "2024-09-09", "2026-12-21"),
    ).toEqual([]);
    const items = planBackfill(single, [head, price("i-sber", "2026-12-13")], "2024-09-09", "2026-12-21");
    expect(items).toHaveLength(1);
    expect(items[0]!.from).toBe("2026-12-14");
  });

  it("ignores today's row for both gates (the quote refresh owns it)", () => {
    const single = [{ ticker: "SBER", instrumentId: "i-sber" }];
    // Only head row + today's refresh row → history still stops at 2024-09-10.
    const items = planBackfill(
      single,
      [price("i-sber", "2024-09-10"), price("i-sber", "2026-12-21")],
      "2024-09-09",
      "2026-12-21",
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.from).toBe("2024-09-11");
  });
});

describe("buildBackfillRecords", () => {
  const target = { ticker: "sber", instrumentId: "i-sber" }; // lowercase → uppercased in id
  const ts = "2026-12-21T00:00:00Z";

  it("builds engine-scheme ids and uppercases the ticker", () => {
    const recs = buildBackfillRecords(
      target,
      [{ date: "2024-09-10", close: "300.5" }],
      "moex",
      "2026-12-21",
      new Set(),
      ts,
    );
    expect(recs).toEqual([
      {
        id: "moex:i-sber:SBER:2024-09-10",
        instrument_id: "i-sber",
        date: "2024-09-10",
        price: "300.5",
        source: "moex",
        local_updated_at: ts,
      },
    ]);
  });

  it("skips points dated today or later (the quote refresh owns today)", () => {
    const recs = buildBackfillRecords(
      target,
      [
        { date: "2026-12-20", close: "300" },
        { date: "2026-12-21", close: "301" }, // today → skipped
        { date: "2026-12-22", close: "302" }, // future → skipped
      ],
      "moex",
      "2026-12-21",
      new Set(),
      ts,
    );
    expect(recs.map((r) => r.date)).toEqual(["2026-12-20"]);
  });

  it("never overwrites a manual price row on the same date", () => {
    const recs = buildBackfillRecords(
      target,
      [
        { date: "2024-09-10", close: "300" }, // manual → skipped
        { date: "2024-09-11", close: "301" },
      ],
      "moex",
      "2026-12-21",
      new Set(["i-sber:2024-09-10"]),
      ts,
    );
    expect(recs.map((r) => r.date)).toEqual(["2024-09-11"]);
  });
});

describe("fetchTargetHistory routing", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("routes crypto tickers to OKX", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({
        code: "0",
        data: [[String(Date.parse("2023-06-01T00:00:00Z")), "1", "1", "1", "50000", "9", "9", "9", "1"]],
      });
    }) as typeof fetch;
    const out = await fetchTargetHistory({ ticker: "BTC-USDT", instrumentId: "i-btc" }, "2023-01-01", "2023-12-31");
    expect(out.source).toBe("okx");
    expect(out.error).toBeNull();
    expect(calls[0]).toContain("www.okx.com");
    expect(calls[0]).toContain("instId=BTC-USDT");
  });

  it("routes `_TOM` tickers to MOEX currency SELT", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({ history: { columns: ["TRADEDATE", "CLOSE"], data: [["2026-12-31", 9960]] } });
    }) as typeof fetch;
    const out = await fetchTargetHistory({ ticker: "GLDRUB_TOM", instrumentId: "i-gld" }, "2026-01-01", "2026-12-31");
    expect(out.source).toBe("moex");
    expect(calls[0]).toContain("/boards/CETS/");
    expect(out.points).toEqual([{ date: "2026-12-31", close: "9960" }]);
  });

  it("routes plain tickers to MOEX stock TQBR", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({ history: { columns: ["TRADEDATE", "CLOSE"], data: [["2026-12-31", 300]] } });
    }) as typeof fetch;
    const out = await fetchTargetHistory({ ticker: "SBER", instrumentId: "i-sber" }, "2026-01-01", "2026-12-31");
    expect(out.source).toBe("moex");
    expect(calls[0]).toContain("/boards/TQBR/");
  });
});