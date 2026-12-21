/**
 * Historical quote clients — OKX 1D candles and MOEX per-security history
 * (the price-backfill sources). Pure parsers plus paginated fetchers against a
 * stubbed fetch; no proxy is configured in tests, so URLs are the direct
 * upstream ones.
 */
import { afterEach, describe, expect, it } from "vitest";
import { parseOkxCandles, fetchOkxCandles } from "../okx";
import { fetchMoexSecurityHistory } from "../moex";

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

const DAY_MS = 86_400_000;
const day = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

describe("parseOkxCandles", () => {
  it("throws on a non-zero API code", () => {
    expect(() => parseOkxCandles({ code: "51001", msg: "instId not found" }, 0)).toThrow(/51001/);
  });

  it("parses close (index 4) into decimal strings dated from the UTC ts", () => {
    const out = parseOkxCandles(
      {
        code: "0",
        data: [
          [String(day("2026-12-03")), "1", "1", "1", "45000.5", "9", "9", "9", "1"],
          [String(day("2026-12-02")), "1", "1", "1", "44000", "9", "9", "9", "1"],
        ],
      },
      day("2026-12-01"),
    );
    expect(out.candles).toEqual([
      { date: "2026-12-03", close: "45000.5" },
      { date: "2026-12-02", close: "44000" },
    ]);
    expect(out.oldestTs).toBe(day("2026-12-02"));
  });

  it("skips pre-window rows and non-positive closes, but still tracks oldestTs across all rows", () => {
    const out = parseOkxCandles(
      {
        code: "0",
        data: [
          [String(day("2026-12-01")), "1", "1", "1", "43000", "9", "9", "9", "1"], // before window
          [String(day("2026-12-02")), "1", "1", "1", "0", "9", "9", "9", "1"], // zero close
          [String(day("2026-12-03")), "1", "1", "1", "45000", "9", "9", "9", "1"],
        ],
      },
      day("2026-12-02"),
    );
    expect(out.candles).toEqual([{ date: "2026-12-03", close: "45000" }]);
    expect(out.oldestTs).toBe(day("2026-12-01"));
  });

  it("returns empty for no data", () => {
    const out = parseOkxCandles({ code: "0", data: [] }, 0);
    expect(out.candles).toEqual([]);
    expect(out.oldestTs).toBeNull();
  });
});

describe("fetchOkxCandles pagination", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("walks the `after` cursor backwards, covering every day of the window", async () => {
    // 250 daily candles newest-first spanning [2023-01-01, 2023-09-07] (249 days).
    const from = "2023-01-01";
    const till = "2023-09-07";
    const fromMs = day(from);
    const server = Array.from({ length: 250 }, (_, i) => ({
      ts: fromMs + (249 - i) * DAY_MS,
      close: 40000 + i,
    }));
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const u = new URL(url);
      const before = Number(u.searchParams.get("before"));
      const after = Number(u.searchParams.get("after"));
      const limit = Number(u.searchParams.get("limit"));
      const rows = server
        .filter((c) => c.ts > before && c.ts < after) // exclusive bounds, like the live API
        .slice(0, limit)
        .map((c) => [String(c.ts), "1", "1", "1", String(c.close), "9", "9", "9", "1"]);
      return jsonResponse({ code: "0", data: rows });
    }) as typeof fetch;

    const out = await fetchOkxCandles("BTC-USDT", from, till);
    expect(out.error).toBeNull();
    expect(out.candles).toHaveLength(250);
    expect(calls).toHaveLength(3); // 100 + 100 + 50
    // `before` stays pinned at the window start on every page.
    expect(calls.every((c) => c.includes(`before=${fromMs - 1}`))).toBe(true);
    // `after` walks backwards by each page's oldest ts.
    expect(calls[1]).toContain(`after=${fromMs + 150 * DAY_MS}`);
    expect(calls[2]).toContain(`after=${fromMs + 50 * DAY_MS}`);
    const dates = out.candles.map((c) => c.date).sort();
    expect(dates[0]).toBe(from);
    expect(dates[249]).toBe(till);
  });

  it("stops after a short page", async () => {
    globalThis.fetch = (async () =>
      jsonResponse({
        code: "0",
        data: [[String(day("2023-06-01")), "1", "1", "1", "50000", "9", "9", "9", "1"]],
      })) as typeof fetch;
    const out = await fetchOkxCandles("BTC-USDT", "2023-01-01", "2023-12-31");
    expect(out.error).toBeNull();
    expect(out.candles).toHaveLength(1);
  });

  it("surfaces a non-zero API code as an error", async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ code: "51001", msg: "instId not found", data: [] })) as typeof fetch;
    const out = await fetchOkxCandles("BAD-USDT", "2023-01-01", "2023-12-31");
    expect(out.error).toMatch(/51001/);
    expect(out.candles).toEqual([]);
  });

  it("treats a code-less 200 payload as an error, not a throw", async () => {
    globalThis.fetch = (async () => jsonResponse({ data: [] })) as typeof fetch;
    const out = await fetchOkxCandles("BTC-USDT", "2023-01-01", "2023-12-31");
    expect(out.error).toMatch(/OKX BTC-USDT/);
    expect(out.candles).toEqual([]);
  });
});

describe("fetchMoexSecurityHistory", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("fetches stocks from TQBR and pages by `start`", async () => {
    const calls: string[] = [];
    let page = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      page += 1;
      // Page 1 full (100 rows) → next page; page 2 short → stop.
      const data =
        page === 1
          ? Array.from({ length: 100 }, (_, i) => ["2026-06-01", 300 + i])
          : [["2026-06-02", 399]];
      return jsonResponse({ history: { columns: ["TRADEDATE", "CLOSE"], data } });
    }) as typeof fetch;

    const out = await fetchMoexSecurityHistory("SBER", "2026-01-01", "2026-12-31");
    expect(out.error).toBeNull();
    expect(out.points).toHaveLength(101);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("/engines/stock/markets/shares/boards/TQBR/securities/SBER.json");
    expect(calls[0]).toContain("from=2026-01-01");
    expect(calls[0]).toContain("till=2026-12-31");
    expect(calls[1]).toContain("start=100");
  });

  it("routes the currency board when asked", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({
        history: { columns: ["TRADEDATE", "CLOSE"], data: [["2026-12-31", 9960]] },
      });
    }) as typeof fetch;
    const out = await fetchMoexSecurityHistory("GLDRUB_TOM", "2026-01-01", "2026-12-31", "currency");
    expect(calls[0]).toContain("/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json");
    expect(out.points).toEqual([{ date: "2026-12-31", close: "9960" }]);
  });

  it("returns partial points and an error on HTTP failure", async () => {
    globalThis.fetch = (async () =>
      ({ ok: false, status: 404, json: async () => ({}) }) as unknown as Response) as typeof fetch;
    const out = await fetchMoexSecurityHistory("SBER", "2026-01-01", "2026-12-31");
    expect(out.points).toEqual([]);
    expect(out.error).toMatch(/MOEX SBER: HTTP 404/);
  });
});