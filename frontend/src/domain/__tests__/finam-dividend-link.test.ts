/**
 * Comma-form issuer comments («Дивиденды по Сбербанк, АО, 003, RU…») and
 * НоваБев (BELU) must resolve; orphanDividendRelinks powers the one-time
 * boot backfill for finam dividend ops imported without an instrument.
 */
import { describe, it, expect } from "vitest";
import { orphanDividendRelinks, parseDividendComment, parseFinamCsv, rowSourceHash } from "../finam";
import { pyStr } from "../decimal";
import type { InstrumentRecord, OperationRecord } from "../../db/records";

function op(partial: Partial<OperationRecord> & { id: string }): OperationRecord {
  return {
    type: "dividend",
    instrument_id: null,
    source: "finam_csv",
    comment: null,
    ...partial,
  } as OperationRecord;
}

function inst(id: string, ticker: string): InstrumentRecord {
  return { id, ticker } as InstrumentRecord;
}

describe("parseDividendComment issuer matching", () => {
  it("matches comma-form Сбербанк АО / АП", () => {
    expect(parseDividendComment("Дивиденды по Сбербанк, АО, 003, RU0009029540 - за 2025 год").ticker).toBe("SBER");
    expect(parseDividendComment("Дивиденды по Сбербанк, АП, 003, RU0009029557 - за 2024 год").ticker).toBe("SBERP");
  });

  it("maps НоваБев Групп to BELU", () => {
    expect(parseDividendComment("Дивиденды по НоваБев Групп, АО, 001, RU000A0HL5M1 - за 6 месяцев").ticker).toBe("BELU");
  });

  it("keeps space-form and gross/tax parsing intact", () => {
    const parts = parseDividendComment(
      "Дивиденды по Газпром нефть, АО, 001, RU0009062467 - Из суммы к выплате 100451.13 руб. удержан налог 15067.00 руб.",
    );
    expect(parts.ticker).toBe("SIBN");
    expect(pyStr(parts.tax!)).toBe("15067.00");
  });
});

describe("orphanDividendRelinks", () => {
  it("links orphan finam dividends to existing instruments only", () => {
    const ops = [
      op({ id: "o1", comment: "Дивиденды по Сбербанк, АО, 003, RU0009029540" }),
      op({ id: "o2", comment: "Дивиденды по НоваБев Групп, АО, 001, RU000A0HL5M1" }),
      op({ id: "o3", comment: "Дивиденды по ФосАгро, АО" }), // no PHOR instrument
      op({ id: "o4", instrument_id: "already-linked", comment: "Дивиденды по Сбербанк, АО" }),
      op({ id: "o5", source: "manual", comment: "Дивиденды по Сбербанк, АО" }),
      op({ id: "o6", type: "buy", comment: "Дивиденды по Сбербанк, АО" }),
    ];
    expect(orphanDividendRelinks(ops, [inst("i-sber", "SBER"), inst("i-belu", "BELU")])).toEqual([
      { opId: "o1", instrumentId: "i-sber" },
      { opId: "o2", instrumentId: "i-belu" },
    ]);
  });

  it("ticker match is case-insensitive", () => {
    const ops = [op({ id: "o1", comment: "Дивиденды по Газпром нефть, АО" })];
    expect(orphanDividendRelinks(ops, [inst("i-sibn", "sibn")])).toEqual([{ opId: "o1", instrumentId: "i-sibn" }]);
  });
});

const HEADER =
  "Дата;Время;Операция;Полное наименование операции;Тикер;Объем транзакции;Валюта;Количество;Цена за штуку;Комментарий";

describe("legacy re-import dedup", () => {
  const comment = "Дивиденды по Сбербанк, АО, 003, RU0009029540 - за 2025 год";
  const csv = [HEADER, `04.08.2025;;Дивиденды;Выплата дивидендов;;7 403,00;RUB;;;"${comment}"`].join("\n");
  const parts = (ticker: string) => [
    "2025-08-04",
    "",
    "Дивиденды",
    "Выплата дивидендов",
    ticker,
    "7403.00",
    "",
    "",
    comment,
  ];

  it("skips a legacy row whose stored hash used the empty ticker part", async () => {
    const legacyHash = await rowSourceHash(parts(""), 1);
    const result = await parseFinamCsv(csv, { existingHashes: [legacyHash] });
    expect(result.rows_inserted).toBe(0);
    expect(result.rows_skipped).toBe(1);
  });

  it("inserts with the resolved ticker when nothing is stored", async () => {
    const result = await parseFinamCsv(csv);
    expect(result.rows_inserted).toBe(1);
    expect(result.rows[0].ticker).toBe("SBER");
    expect(result.rows[0].source_hash).toBe(await rowSourceHash(parts("SBER"), 1));
    expect(result.rows[0].source_hash).not.toBe(await rowSourceHash(parts(""), 1));
  });
});