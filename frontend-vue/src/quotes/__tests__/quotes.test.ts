/**
 * P5 quote module tests — pure parsers and routing only (no network).
 */
import { describe, expect, it } from "vitest";
import { parseMoexMarketdata } from "../moex";
import { parseOkxTicker } from "../okx";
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