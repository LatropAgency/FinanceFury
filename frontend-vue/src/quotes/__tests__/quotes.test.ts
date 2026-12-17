/**
 * P5 quote module tests — pure parsers, routing, and fetch retry policy (no network).
 */
import { afterEach, describe, expect, it } from "vitest";
import { fetchMoexChunk, MAX_ATTEMPTS, parseMoexMarketdata, parseImoexHistory } from "../moex";
import { parseOkxTicker } from "../okx";
import { parseCbrDaily, parseCbrDailyJson } from "../cbr";
import { routeTickers, refreshUnitCount, isCurrencyTicker, runQuoteRefresh } from "../engine";

describe("parseMoexMarketdata", () => {
  it("parses column-indexed rows and prefers LCLOSEPRICE over LAST", () => {
    const quotes = parseMoexMarketdata({
      marketdata: {
        columns: ["SECID", "LAST", "LCLOSEPRICE"],
        data: [
          ["SBER", 310.5, 309.9],
          ["GAZP", 160.2, null],
          ["TCSMG", null, null],
          ["RTSM", 2500, 2500],
        ],
      },
    });
    expect(quotes).toEqual([
      { ticker: "SBER", price: "309.9" },
      { ticker: "GAZP", price: "160.2" },
      { ticker: "RTSM", price: "2500" },
    ]);
  });

  it("uppercases SECIDs and skips malformed rows", () => {
    const quotes = parseMoexMarketdata({
      marketdata: {
        columns: ["SECID", "LAST", "LCLOSEPRICE"],
        data: [
          ["sber", 300, 301],
          [null, 10, 10],
          ["", 10, 10],
          [0, 10, 10],
        ],
      },
    });
    expect(quotes).toEqual([{ ticker: "SBER", price: "301" }]);
  });

  it("ignores non-positive and non-numeric prices", () => {
    const quotes = parseMoexMarketdata({
      marketdata: {
        columns: ["SECID", "LAST", "LCLOSEPRICE"],
        data: [
          ["ZERO", 0, 0],
          ["NEG", -5, -1],
          ["STR", "abc", "def"],
          ["OK", 10, 11],
        ],
      },
    });
    expect(quotes).toEqual([{ ticker: "OK", price: "11" }]);
  });

  it("handles reordered columns and missing blocks", () => {
    expect(
      parseMoexMarketdata({
        marketdata: { columns: ["LCLOSEPRICE", "SECID"], data: [[12.5, "LKOH"]] },
      }),
    ).toEqual([{ ticker: "LKOH", price: "12.5" }]);
    expect(parseMoexMarketdata({})).toEqual([]);
    expect(
      parseMoexMarketdata({ marketdata: { columns: ["SECID"], data: [["SBER"]] } }),
    ).toEqual([]);
  });

  it("carries LASTCHANGEPRCNT when the column is present", () => {
    const quotes = parseMoexMarketdata({
      marketdata: {
        columns: ["SECID", "LAST", "LCLOSEPRICE", "LASTCHANGEPRCNT"],
        data: [
          ["SBER", 310.5, 309.9, 1.23],
          ["GAZP", 160.2, 158.5, -2.5],
          ["TRN3", 100, 99.9, null],
          ["ABC", 10, 10, "0"],
        ],
      },
    });
    expect(quotes).toEqual([
      { ticker: "SBER", price: "309.9", change: 1.23 },
      { ticker: "GAZP", price: "158.5", change: -2.5 },
      { ticker: "TRN3", price: "99.9" },
      { ticker: "ABC", price: "10", change: 0 },
    ]);
  });

  it("omits the change key when the column is absent (toEqual parity)", () => {
    const quotes = parseMoexMarketdata({
      marketdata: {
        columns: ["SECID", "LAST"],
        data: [["SBER", 310.5]],
      },
    });
    expect(quotes).toEqual([{ ticker: "SBER", price: "310.5" }]);
    expect(Object.keys(quotes[0]!).sort()).toEqual(["price", "ticker"]);
  });

  it("ignores non-finite LASTCHANGEPRCNT values", () => {
    const quotes = parseMoexMarketdata({
      marketdata: {
        columns: ["SECID", "LAST", "LASTCHANGEPRCNT"],
        data: [
          ["BAD", 10, "abc"],
          ["NAN", 11, Number.NaN],
          ["STR", 12, "1.5"],
        ],
      },
    });
    expect(quotes).toEqual([
      { ticker: "BAD", price: "10" },
      { ticker: "NAN", price: "11" },
      { ticker: "STR", price: "12", change: 1.5 },
    ]);
  });
});

describe("parseImoexHistory", () => {
  it("parses column-indexed TRADEDATE/CLOSE rows", () => {
    const points = parseImoexHistory({
      history: {
        columns: ["TRADEDATE", "CLOSE"],
        data: [
          ["2026-12-14", 3000.5],
          ["2026-12-15", 3010.25],
        ],
      },
    });
    expect(points).toEqual([
      { date: "2026-12-14", close: "3000.5" },
      { date: "2026-12-15", close: "3010.25" },
    ]);
  });

  it("handles reordered columns and skips malformed rows", () => {
    const points = parseImoexHistory({
      history: {
        columns: ["CLOSE", "TRADEDATE"],
        data: [
          [2900, "2026-12-13"],
          [null, "2026-12-12"],
          [-1, "2026-12-11"],
          [0, "2026-12-10"],
          [2950.5, ""],
        ],
      },
    });
    expect(points).toEqual([{ date: "2026-12-13", close: "2900" }]);
  });

  it("returns an empty list for missing or malformed blocks", () => {
    expect(parseImoexHistory({})).toEqual([]);
    expect(parseImoexHistory({ history: { columns: ["TRADEDATE"] } })).toEqual([]);
    expect(
      parseImoexHistory({ history: { columns: ["TRADEDATE", "CLOSE"], data: null as never } }),
    ).toEqual([]);
  });
});

describe("parseOkxTicker", () => {
  it("returns the last price string", () => {
    expect(parseOkxTicker({ code: "0", data: [{ instId: "BTC-USDT", last: "97123.4" }] })).toBe(
      "97123.4",
    );
  });

  it("throws on a non-zero API code", () => {
    expect(() => parseOkxTicker({ code: "51001", msg: "instId not found" })).toThrow(
      /51001.*instId not found/,
    );
    expect(() => parseOkxTicker({})).toThrow(/OKX \?/);
  });

  it("returns null when the price is missing or invalid", () => {
    expect(parseOkxTicker({ code: "0", data: [{ last: "" }] })).toBeNull();
    expect(parseOkxTicker({ code: "0", data: [] })).toBeNull();
    expect(parseOkxTicker({ code: "0", data: [{ last: "0" }] })).toBeNull();
    expect(parseOkxTicker({ code: "0" })).toBeNull();
  });
});

describe("parseCbrDaily", () => {
  const SAMPLE = `<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="02.12.2026" name="Foreign Currency Market">
  <Valute ID="R01235">
    <NumCode>840</NumCode>
    <CharCode>USD</CharCode>
    <Nominal>1</Nominal>
    <Name>Доллар США</Name>
    <Value>78,1234</Value>
    <VunitRate>78,1234</VunitRate>
  </Valute>
  <Valute ID="R01239">
    <NumCode>978</NumCode>
    <CharCode>EUR</CharCode>
    <Nominal>1</Nominal>
    <Name>Евро</Name>
    <Value>86,4501</Value>
    <VunitRate>86,4501</VunitRate>
  </Valute>
  <Valute ID="R01090">
    <NumCode>985</NumCode>
    <CharCode>PLN</CharCode>
    <Nominal>1</Nominal>
    <Value>19,8765</Value>
  </Valute>
  <Valute ID="R0331">
    <NumCode>933</NumCode>
    <CharCode>BYN</CharCode>
    <Nominal>1</Nominal>
    <Name>Белорусский рубль</Name>
    <Value>25,4</Value>
    <VunitRate>25,4</VunitRate>
  </Valute>
  <Valute ID="R01720">
    <NumCode>826</NumCode>
    <CharCode>GBP</CharCode>
    <Nominal>1</Nominal>
    <Name>Фунт стерлингов</Name>
    <Value>98,7654</Value>
    <VunitRate>98,7654</VunitRate>
  </Valute>
</ValCurs>`;

  it("converts the DD.MM.YYYY feed date to YYYY-MM-DD", () => {
    expect(parseCbrDaily(SAMPLE)?.date).toBe("2026-12-02");
  });

  it("keeps only tracked currencies and converts comma decimals", () => {
    const daily = parseCbrDaily(SAMPLE);
    expect(daily?.rates).toEqual([
      { currency: "USD", rub_per_unit: "78.1234" },
      { currency: "EUR", rub_per_unit: "86.4501" },
      { currency: "PLN", rub_per_unit: "19.8765" },
      { currency: "BYN", rub_per_unit: "25.4" },
    ]);
  });

  it("divides Value by Nominal when VunitRate is absent", () => {
    const xml = `<ValCurs Date="01.03.2024" name="Foreign Currency Market">
      <Valute ID="R01239"><CharCode>EUR</CharCode><Nominal>10</Nominal><Value>864,5010</Value></Valute>
      <Valute ID="R01090"><CharCode>PLN</CharCode><Nominal>100</Nominal><Value>1987,6500</Value></Valute>
    </ValCurs>`;
    expect(parseCbrDaily(xml)?.rates).toEqual([
      { currency: "EUR", rub_per_unit: "86.4501" },
      { currency: "PLN", rub_per_unit: "19.8765" },
    ]);
  });

  it("returns null when the feed date is missing or the body is not a daily feed", () => {
    expect(parseCbrDaily("<html><body>denied</body></html>")).toBeNull();
    expect(parseCbrDaily("<ValCurs><Valute><CharCode>USD</CharCode></Valute></ValCurs>")).toBeNull();
  });
});

describe("parseCbrDailyJson", () => {
  const SAMPLE = JSON.stringify({
    Date: "2026-12-16T11:30:00+03:00",
    PreviousDate: "2026-12-15T11:30:00+03:00",
    Valute: {
      USD: { ID: "R01235", NumCode: "840", CharCode: "USD", Nominal: 1, Name: "Доллар США", Value: 83.3603, Previous: 83.2 },
      EUR: { ID: "R01239", NumCode: "978", CharCode: "EUR", Nominal: 1, Name: "Евро", Value: 92.15, Previous: 92.0 },
      PLN: { ID: "R01090", NumCode: "985", CharCode: "PLN", Nominal: 1, Name: "Злотый", Value: 22.4, Previous: 22.3 },
      BYN: { ID: "R0331", NumCode: "933", CharCode: "BYN", Nominal: 1, Name: "Белорусский рубль", Value: 24.8, Previous: 24.7 },
      GBP: { ID: "R01720", NumCode: "826", CharCode: "GBP", Nominal: 1, Name: "Фунт стерлингов", Value: 104.5, Previous: 104.4 },
    },
  });

  it("extracts the ISO date from the Date timestamp", () => {
    expect(parseCbrDailyJson(SAMPLE)?.date).toBe("2026-12-16");
  });

  it("keeps only tracked currencies, Value ÷ Nominal as decimal strings", () => {
    const daily = parseCbrDailyJson(SAMPLE);
    expect(daily?.rates).toEqual([
      { currency: "USD", rub_per_unit: "83.3603" },
      { currency: "EUR", rub_per_unit: "92.15" },
      { currency: "PLN", rub_per_unit: "22.4" },
      { currency: "BYN", rub_per_unit: "24.8" },
    ]);
  });

  it("divides Value by Nominal when Nominal is greater than one", () => {
    const json = JSON.stringify({
      Date: "2024-03-01T11:30:00+03:00",
      Valute: {
        EUR: { Nominal: 10, Value: 864.501 },
        PLN: { Nominal: 100, Value: 1987.65 },
      },
    });
    expect(parseCbrDailyJson(json)?.rates).toEqual([
      { currency: "EUR", rub_per_unit: "86.4501" },
      { currency: "PLN", rub_per_unit: "19.8765" },
    ]);
  });

  it("returns null when the body is not a daily_json feed", () => {
    expect(parseCbrDailyJson("<!doctype html><html>denied</html>")).toBeNull();
    expect(parseCbrDailyJson('{"foo":1}')).toBeNull();
  });
});

describe("routeTickers", () => {
  it("splits crypto pairs to OKX and the rest to MOEX, uppercased", () => {
    expect(routeTickers(["BTC-USDT", "sber", "ETH-USDT", "gazp"])).toEqual({
      moex: ["SBER", "GAZP"],
      okx: ["BTC-USDT", "ETH-USDT"],
    });
  });

  it("counts progress units as MOEX chunks plus OKX instruments", () => {
    // 0 tickers → 0 units
    expect(refreshUnitCount([])).toBe(0);
    // 60 MOEX tickers → 2 chunks; 2 OKX → 2 units; total 4
    const targets = [
      ...Array.from({ length: 60 }, (_, i) => ({ ticker: `T${i}`, instrumentId: `i${i}` })),
      { ticker: "BTC-USDT", instrumentId: "c1" },
      { ticker: "ETH-USDT", instrumentId: "c2" },
    ];
    expect(refreshUnitCount(targets)).toBe(4);
  });

  it("counts `_TOM` currency tickers as a separate MOEX chunk group", () => {
    // 49 stocks + 1 currency ticker: split → 1 + 1 chunks; a lumped count
    // would give ceil(50/50) = 1 — so this pins the split, not just the total.
    const targets = [
      ...Array.from({ length: 49 }, (_, i) => ({ ticker: `T${i}`, instrumentId: `i${i}` })),
      { ticker: "GLDRUB_TOM", instrumentId: "g1" },
    ];
    expect(refreshUnitCount(targets)).toBe(2);
  });
});

describe("isCurrencyTicker", () => {
  it("routes the `_TOM` FX/metals family to MOEX currency SELT, case-insensitively", () => {
    expect(isCurrencyTicker("GLDRUB_TOM")).toBe(true);
    expect(isCurrencyTicker("gldrub_tom")).toBe(true);
    expect(isCurrencyTicker("CNY_RUB_TOM")).toBe(true);
    expect(isCurrencyTicker("SIBN")).toBe(false);
    expect(isCurrencyTicker("BTC-USDT")).toBe(false);
  });
});

describe("fetchMoexChunk retry policy", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const jsonResponse = (body: unknown): Response =>
    ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

  it("retries once when the first attempt stalls, then succeeds", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) throw new DOMException("The operation was aborted.", "TimeoutError");
      return jsonResponse({ marketdata: { columns: ["SECID", "LAST"], data: [["SIBN", 503.1]] } });
    }) as typeof fetch;
    const out = await fetchMoexChunk(["SIBN"], { retryDelayMs: 0 });
    expect(calls).toBe(2);
    expect(out.quotes).toEqual([{ ticker: "SIBN", price: "503.1" }]);
    expect(out.error).toBeNull();
  });

  it("does not retry on 4xx responses", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
    }) as typeof fetch;
    const out = await fetchMoexChunk(["SIBN"], { retryDelayMs: 0 });
    expect(calls).toBe(1);
    expect(out.quotes).toEqual([]);
    expect(out.error).toMatch(/HTTP 404/);
  });

  it("retries on 5xx and reports the error after exhausting attempts", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
    }) as typeof fetch;
    const out = await fetchMoexChunk(["GAZP"], { retryDelayMs: 0 });
    expect(calls).toBe(MAX_ATTEMPTS);
    expect(out.quotes).toEqual([]);
    expect(out.error).toMatch(/MOEX GAZP: HTTP 503/);
  });

  it("reports transport failures after all attempts are exhausted", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    const out = await fetchMoexChunk(["SBER"], { retryDelayMs: 0 });
    expect(calls).toBe(MAX_ATTEMPTS);
    expect(out.error).toMatch(/MOEX SBER: Failed to fetch/);
  });

  it("defaults to the stock board (TQBR)", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse({ marketdata: { columns: ["SECID", "LAST"], data: [["SIBN", 503.1]] } });
    }) as typeof fetch;
    await fetchMoexChunk(["SIBN"], { retryDelayMs: 0 });
    expect(urls[0]).toContain("/engines/stock/markets/shares/boards/TQBR/");
  });

  it("fetches `board: currency` from the SELT board (CETS)", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse({ marketdata: { columns: ["SECID", "LAST"], data: [["GLDRUB_TOM", 9960]] } });
    }) as typeof fetch;
    const out = await fetchMoexChunk(["GLDRUB_TOM"], { retryDelayMs: 0, board: "currency" });
    expect(urls[0]).toContain("/engines/currency/markets/selt/boards/CETS/");
    expect(urls[0]).toContain("securities=GLDRUB_TOM");
    expect(out.quotes).toEqual([{ ticker: "GLDRUB_TOM", price: "9960" }]);
  });
});

describe("runQuoteRefresh board split", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("sends `_TOM` tickers to CETS and stocks to TQBR, merging both into records", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/boards/CETS/")) {
        return { ok: true, status: 200, json: async () => ({ marketdata: { columns: ["SECID", "LAST", "LASTCHANGEPRCNT"], data: [["GLDRUB_TOM", 9960, 0.02]] } }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({ marketdata: { columns: ["SECID", "LAST"], data: [["SIBN", 504.5]] } }) } as unknown as Response;
    }) as typeof fetch;

    const out = await runQuoteRefresh(
      [
        { ticker: "SIBN", instrumentId: "inst-sibn" },
        { ticker: "GLDRUB_TOM", instrumentId: "inst-gld" },
      ],
      "2026-12-17",
      () => {},
    );

    expect(urls.some((u) => u.includes("/boards/CETS/") && u.includes("GLDRUB_TOM"))).toBe(true);
    expect(urls.some((u) => u.includes("/boards/TQBR/") && u.includes("SIBN"))).toBe(true);
    expect(out.fetched).toBe(2);
    const gld = out.records.find((r) => r.instrument_id === "inst-gld");
    expect(gld).toMatchObject({ price: "9960", source: "moex", date: "2026-12-17" });
    expect(out.changes.GLDRUB_TOM).toBe(0.02);
  });
});