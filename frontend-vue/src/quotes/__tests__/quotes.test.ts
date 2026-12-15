/**
 * P5 quote module tests — pure parsers and routing only (no network).
 */
import { describe, expect, it } from "vitest";
import { parseMoexMarketdata } from "../moex";
import { parseOkxTicker } from "../okx";
import { parseCbrDaily } from "../cbr";
import { routeTickers, refreshUnitCount } from "../engine";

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
});