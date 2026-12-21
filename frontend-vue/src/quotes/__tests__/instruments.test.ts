/**
 * Phase-5 instrument-metadata tests — pure parsers + suggestion ranking only
 * (no network, no Dexie), mirroring sectors.test.ts conventions.
 *
 * Card fixture is the live `/iss/securities/SBER.json` description block
 * (iss.only=description&iss.meta=off); board fixture uses the live TQBR
 * `securities.json` column layout (subset, order-independent).
 */
import { describe, expect, it } from "vitest";
import type { InstrumentRecord } from "@core/db/records";
import { parseBoardSecurities, parseIssCard, suggestTickers } from "../instruments";

// Live SBER card (trimmed to the rows the parser maps).
const SBER_CARD = {
  description: {
    columns: ["name", "title", "value", "type", "sort_order", "is_hidden", "precision"],
    data: [
      ["SECID", "Код ценной бумаги", "SBER"],
      ["ISSUENAME", "Наименование ценной бумаги", "Акции обыкновенные"],
      ["NAME", "Полное наименование", "Сбербанк России ПАО ао"],
      ["SHORTNAME", "Краткое наименование", "Сбербанк"],
      ["ISIN", "ISIN код", "RU0009029540"],
      ["REGNUMBER", "Номер государственной регистрации", "10301481B"],
      ["FACEVALUE", "Номинальная стоимость", "3"],
      ["LATNAME", "Английское наименование", "Sberbank"],
      ["LISTLEVEL", "Уровень листинга", "1"],
      ["TYPENAME", "Вид/категория ценной бумаги", "Акция обыкновенная"],
    ],
  },
};

// Live TQBR board layout (subset of the real 27 columns).
const TQBR_BODY = {
  securities: {
    columns: [
      "SECID",
      "BOARDID",
      "SHORTNAME",
      "STATUS",
      "SECNAME",
      "ISIN",
      "CURRENCYID",
      "SECTYPE",
      "LISTLEVEL",
    ],
    data: [
      ["SBER", "TQBR", "Сбербанк", "A", "Сбербанк ао", "RU0009029540", "RUB", "common_share", "1"],
      ["GAZP", "TQBR", "ГАЗПРОМ ао", "A", "Газпром ао", "RU0004603210", "RUB", "common_share", "1"],
    ],
  },
};

function mkInstrument(ticker: string, shortName: string | null): InstrumentRecord {
  return {
    id: `id-${ticker}`,
    ticker,
    name: null,
    short_name: shortName,
    lat_name: null,
    issue_name: null,
    isin: null,
    reg_number: null,
    type_name: null,
    sec_type: null,
    face_value: null,
    list_level: null,
    mic: null,
    sector: null,
    currency: "RUB",
    aliases: [],
    moex_updated_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    local_updated_at: "2026-01-01T00:00:00.000Z",
  };
}

describe("parseIssCard", () => {
  it("maps the live SBER description card to instrument fields", () => {
    expect(parseIssCard(SBER_CARD)).toEqual({
      name: "Сбербанк России ПАО ао",
      short_name: "Сбербанк",
      lat_name: "Sberbank",
      issue_name: "Акции обыкновенные",
      isin: "RU0009029540",
      reg_number: "10301481B",
      type_name: "Акция обыкновенная",
      face_value: "3",
      list_level: "1",
    });
  });

  it("locates name/value by column name, not position", () => {
    const body = {
      description: {
        columns: ["value", "title", "name"],
        data: [["Сбербанк", "Краткое наименование", "SHORTNAME"]],
      },
    };
    expect(parseIssCard(body)?.short_name).toBe("Сбербанк");
  });

  it("keeps missing or empty fields null", () => {
    const body = {
      description: {
        columns: ["name", "title", "value"],
        data: [
          ["SHORTNAME", "Краткое наименование", ""],
          ["ISIN", "ISIN код", "RU0009029540"],
        ],
      },
    };
    const fields = parseIssCard(body);
    expect(fields?.short_name).toBeNull();
    expect(fields?.isin).toBe("RU0009029540");
  });

  it("returns null on malformed payloads", () => {
    expect(parseIssCard(null)).toBeNull();
    expect(parseIssCard({})).toBeNull();
    expect(parseIssCard({ description: { columns: "nope", data: "nope" } })).toBeNull();
    expect(parseIssCard({ description: { columns: ["name"], data: [] } })).toBeNull();
    expect(parseIssCard({ description: { columns: ["name", "value"], data: [null, ["NAME", "x"]] } })).toEqual({
      name: "x",
      short_name: null,
      lat_name: null,
      issue_name: null,
      isin: null,
      reg_number: null,
      type_name: null,
      face_value: null,
      list_level: null,
    });
  });
});

describe("parseBoardSecurities", () => {
  it("parses the live TQBR securities block", () => {
    expect(parseBoardSecurities(TQBR_BODY)).toEqual([
      { secid: "SBER", shortname: "Сбербанк", secname: "Сбербанк ао", isin: "RU0009029540", currencyid: "RUB" },
      { secid: "GAZP", shortname: "ГАЗПРОМ ао", secname: "Газпром ао", isin: "RU0004603210", currencyid: "RUB" },
    ]);
  });

  it("locates columns by name, not position", () => {
    const body = {
      securities: {
        columns: ["SHORTNAME", "SECID"],
        data: [["Сбербанк", "sber"]],
      },
    };
    expect(parseBoardSecurities(body)).toEqual([
      { secid: "SBER", shortname: "Сбербанк", secname: null, isin: null, currencyid: null },
    ]);
  });

  it("never throws on malformed payloads and skips rows without SECID", () => {
    expect(parseBoardSecurities(null)).toEqual([]);
    expect(parseBoardSecurities({})).toEqual([]);
    expect(parseBoardSecurities({ securities: { columns: "nope", data: [] } })).toEqual([]);
    expect(
      parseBoardSecurities({
        securities: { columns: ["SECID"], data: [null, [""], ["  "], ["BTC"]] },
      }),
    ).toEqual([{ secid: "BTC", shortname: null, secname: null, isin: null, currencyid: null }]);
  });
});

describe("suggestTickers", () => {
  // Queries stay Latin-safe (no Cyrillic homoglyphs); names are fixtures.
  const local = [mkInstrument("SBER", "Сбербанк"), mkInstrument("BTC", "Bitcoin")];
  const moex = [
    { secid: "SBER", shortname: "Sberbank Ltd", secname: null, isin: null, currencyid: "RUB" },
    { secid: "SBERP", shortname: "Сбербанк пб", secname: null, isin: null, currencyid: "RUB" },
    { secid: "GAZP", shortname: "ГАЗПРОМ ао", secname: null, isin: null, currencyid: "RUB" },
  ];

  it("returns nothing for an empty query", () => {
    expect(suggestTickers("", local, moex)).toEqual([]);
    expect(suggestTickers("   ", local, moex)).toEqual([]);
  });

  it("ranks exact > prefix > ticker-sort, case-insensitive", () => {
    // "sber": SBER exact (0), SBERP prefix (1) — GAZP/BTC excluded.
    expect(suggestTickers("sber", local, moex).map((s) => s.ticker)).toEqual(["SBER", "SBERP"]);
    // "sb": both prefixes, sorted by ticker.
    expect(suggestTickers("sb", local, moex).map((s) => s.ticker)).toEqual(["SBER", "SBERP"]);
  });

  it("matches on the display name (substring)", () => {
    expect(suggestTickers("coin", local, moex).map((s) => s.ticker)).toEqual(["BTC"]);
  });

  it("dedupes by ticker with the local entry winning", () => {
    const sber = suggestTickers("sber", local, moex).filter((s) => s.ticker === "SBER");
    expect(sber).toHaveLength(1);
    expect(sber[0]?.name).toBe("Сбербанк"); // local short_name, not MOEX's
  });

  it("honors the limit", () => {
    expect(suggestTickers("sb", local, moex, 1)).toHaveLength(1);
  });
});
