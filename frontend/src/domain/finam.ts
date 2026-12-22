/**
 * Port of backend/app/services/finam_import.py — Finam broker CSV parsing.
 *
 * This is the PURE PARSING LAYER: no DB, no instrument creation. Rows come out
 * with `ticker` (the caller maps ticker → instrument_id when persisting);
 * dedup uses an injected `existingHashes` set (the caller supplies the account's
 * stored source hashes). `row_source_hash` matches the Python sha256 hex of
 * `"|".join(parts) + "|#N"` computed via WebCrypto (async).
 *
 * Money stays as scale-preserving strings end-to-end (pyStr == Python
 * str(Decimal)), so dedup hashes are byte-identical to the backend — except
 * for comma-form dividend comments, where the frontend issuer fix below
 * intentionally diverges (the backend still has the matching bug); legacy
 * re-imports stay deduped via the empty-ticker hash variant in parseFinamCsv.
 */
import type { InstrumentRecord, OperationRecord, OperationType } from "../db/records";
import { type PyDecimal, parseDec, pyAbs, pyStr, pyTruthy } from "./decimal";

export const EXPECTED_HEADERS: readonly string[] = [
  "Дата",
  "Время",
  "Операция",
  "Полное наименование операции",
  "Тикер",
  "Объем транзакции",
  "Валюта",
  "Количество",
  "Цена за штуку",
  "Комментарий",
];

/** Optional Finam columns (name varies by export version). Not required. */
export const OPTIONAL_NAME_HEADERS: readonly string[] = [
  "Краткое наименование ценной бумаги",
  "Краткое наименование",
];

export const TICKER_ALIASES: Readonly<Record<string, string>> = {
  GOLDRUB_TOM: "GLDRUB_TOM",
};

/** Longer names first for ambiguous matching. */
export const ISSUER_TICKER_MAP: readonly (readonly [string, string])[] = [
  ["Сбербанк АП", "SBERP"],
  ["Сбербанк АО", "SBER"],
  ["Газпром нефть", "SIBN"],
  ["Газпром", "GAZP"],
  ["ФосАгро", "PHOR"],
  ["Лукойл", "LKOH"],
  ["Новатэк", "NVTK"],
  ["Роснефть", "ROSN"],
  ["АЛРОСА", "ALRS"],
  ["Белуга", "BELU"],
  ["НоваБев", "BELU"],
  ["Полюс", "PLZL"],
];

/** Mirrors the backend's raw ValueError messages (parsed rows throw FinamError). */
export class FinamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinamError";
  }
}

// ---------------------------------------------------------------------------
// Field parsers
// ---------------------------------------------------------------------------

/** Python `_parse_date`: %d.%m.%Y, %Y-%m-%d, %d/%m/%Y (strptime is lenient
 *  about zero-padding; day-in-month is validated). */
export function parseFinamDate(raw: string): string {
  const text = raw.trim();
  // strptime: %Y is exactly 4 digits; %d/%m accept 1–2 digits (calendar
  // validation happens via the Date round-trip below).
  const patterns: [RegExp, "dmy" | "ymd"][] = [
    [/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, "dmy"],
    [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, "ymd"],
    [/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, "dmy"],
  ];
  for (const [re, order] of patterns) {
    const m = re.exec(text);
    if (!m) {
      continue;
    }
    let year: number;
    let month: number;
    let day: number;
    if (order === "dmy") {
      day = Number(m[1]);
      month = Number(m[2]);
      year = Number(m[3]);
    } else {
      year = Number(m[1]);
      month = Number(m[2]);
      day = Number(m[3]);
    }
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      year < 1 ||
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      continue; // strptime raises ValueError → try next format
    }
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  throw new FinamError(`Unsupported date: ${raw}`);
}

/** Python `_parse_time`: %H:%M:%S then %H:%M; None when absent/invalid. */
export function parseFinamTime(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const text = raw.trim();
  if (!text) {
    return null;
  }
  // strptime is lenient: %H/%M/%S each accept 1-2 digits ("1:2:3" → 01:02:03).
  const patterns = [/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/, /^(\d{1,2}):(\d{1,2})$/];
  for (const re of patterns) {
    const m = re.exec(text);
    if (!m) {
      continue;
    }
    const h = Number(m[1]);
    const min = Number(m[2]);
    const s = m[3] !== undefined ? Number(m[3]) : 0;
    if (h > 23 || min > 59 || s > 59) {
      continue;
    }
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return null;
}

/** Python `map_operation_type` — order matters (комисс before ввод, etc.). */
export function mapOperationType(operation: string, fullName: string): OperationType {
  const blob = `${operation} ${fullName}`.toLowerCase();
  if (blob.includes("комисс")) {
    return "fee";
  }
  if (blob.includes("дивиденд")) {
    return "dividend";
  }
  if (blob.includes("вывод")) {
    return "withdrawal";
  }
  if (blob.includes("ввод")) {
    return "deposit";
  }
  if (blob.includes("продажа")) {
    return "sell";
  }
  if (blob.includes("покупка")) {
    return "buy";
  }
  // Frontend-only corporate actions (backend does not emit these; parsed on import).
  if (blob.includes("сплит") || blob.includes("дроблен") || blob.includes("split")) {
    return "split";
  }
  if (blob.includes("спинофф") || blob.includes("spin-off") || blob.includes("spinoff")) {
    return "spinoff";
  }
  if (blob.includes("слияни") || blob.includes("консолидац") || blob.includes("merge")) {
    return "merge";
  }
  throw new FinamError(`Unknown operation type: ${operation} / ${fullName}`);
}

/** Python `normalize_ticker`: trim + upper + alias map; falsy → null. */
export function normalizeTicker(ticker: string | null | undefined): string | null {
  if (!ticker) {
    return null;
  }
  const value = ticker.trim().toUpperCase();
  if (!value) {
    return null;
  }
  return TICKER_ALIASES[value] ?? value;
}

export interface DividendCommentParts {
  ticker: string | null;
  gross: PyDecimal | null;
  tax: PyDecimal | null;
}

/** Python `parse_dividend_comment` — issuer map (longest-first) + amount regexes. Frontend-only divergences: comma-stripped issuer matching and НоваБев→BELU (amount regexes run on the raw comment, unchanged). */
export function parseDividendComment(comment: string | null | undefined): DividendCommentParts {
  if (!comment) {
    return { ticker: null, gross: null, tax: null };
  }
  let ticker: string | null = null;
  // Finam writes «Сбербанк, АО, 003, RU…» — commas split issuer from org form,
  // so match against comma-stripped text («Сбербанк АО»).
  const lower = comment.toLowerCase().replace(/,\s*/g, " ");
  for (const [issuer, mapped] of ISSUER_TICKER_MAP) {
    if (lower.includes(issuer.toLowerCase())) {
      ticker = mapped;
      break;
    }
  }
  let gross: PyDecimal | null = null;
  let tax: PyDecimal | null = null;
  let grossMatch = /(?:сумма|gross|начислено)[^\d\-]*([\d\s]+[.,]\d+)/i.exec(comment);
  if (!grossMatch) {
    grossMatch = /([\d\s]+[.,]\d+)\s*RUB/i.exec(comment);
  }
  const taxMatch = /(?:налог|tax)[^\d\-]*([\d\s]+[.,]\d+)/i.exec(comment);
  if (grossMatch) {
    gross = parseDec(grossMatch[1]);
  }
  if (taxMatch) {
    tax = parseDec(taxMatch[1]);
  }
  return { ticker, gross, tax };
}

/**
 * One-time backfill candidates: Finam dividend operations imported while the
 * issuer matcher missed the comment (comma-form «Сбербанк, АО», НоваБев) carry
 * no instrument_id. Returns relink suggestions for ops whose comment now
 * parses to an EXISTING instrument's ticker — nothing is created here, so ops
 * for tickers the user never recorded stay unlinked. Pure; the caller writes.
 */
export function orphanDividendRelinks(
  ops: readonly OperationRecord[],
  instruments: readonly InstrumentRecord[],
): Array<{ opId: string; instrumentId: string }> {
  const byTicker = new Map(instruments.map((i) => [i.ticker.toUpperCase(), i.id]));
  const out: Array<{ opId: string; instrumentId: string }> = [];
  for (const op of ops) {
    if (op.type !== "dividend" || op.instrument_id || op.source !== "finam_csv") {
      continue;
    }
    const { ticker } = parseDividendComment(op.comment);
    if (ticker === null) continue;
    const instrumentId = byTicker.get(ticker);
    if (instrumentId) out.push({ opId: op.id, instrumentId });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

/** sha256 hex of a UTF-8 string via WebCrypto (Python hashlib.sha256 parity). */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Python `row_source_hash(parts, occurrence)`. */
export function rowSourceHash(parts: string[], occurrence: number): Promise<string> {
  return sha256Hex(`${parts.join("|")}|#${occurrence}`);
}

// ---------------------------------------------------------------------------
// CSV reader (Python csv.DictReader semantics, delimiter ";")
// ---------------------------------------------------------------------------

/**
 * Minimal CSV parser matching Python's csv module (excel dialect):
 * delimiter ";", quotechar '"', doubled quotes inside quoted fields, quoted
 * fields may contain delimiters and newlines. Blank lines yield no row
 * (DictReader skips zero-field rows).
 */
export function parseCsvRows(text: string, delimiter = ";"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false; // just closed a quote; trailing chars are literal
  let rowHasContent = false;

  const endField = () => {
    row.push(field);
    field = "";
    afterQuote = false;
  };
  const endRow = () => {
    endField();
    if (rowHasContent || row.length > 0 || field !== "") {
      rows.push(row);
    }
    row = [];
    rowHasContent = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !afterQuote && field === "") {
      inQuotes = true;
      rowHasContent = true;
      continue;
    }
    if (ch === delimiter) {
      endField();
      rowHasContent = true;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      endRow();
      continue;
    }
    field += ch;
    rowHasContent = true;
  }
  if (rowHasContent || field !== "" || row.length > 0) {
    endRow();
  }
  return rows;
}

/** csv.DictReader over parsed rows: first row = fieldnames, rest = records. */
export function toDictRows(rows: string[][]): { fieldnames: string[]; data: Record<string, string | undefined>[] } {
  if (rows.length === 0) {
    return { fieldnames: [], data: [] };
  }
  const fieldnames = rows[0];
  const data = rows.slice(1).map((values) => {
    const rec: Record<string, string | undefined> = {};
    for (let i = 0; i < fieldnames.length; i++) {
      // Missing trailing fields stay undefined (Python restval=None).
      rec[fieldnames[i]] = values[i];
    }
    return rec;
  });
  return { fieldnames, data };
}

// ---------------------------------------------------------------------------
// Row import (mirrors import_finam_csv's per-row loop)
// ---------------------------------------------------------------------------

export interface FinamParsedOperation {
  op_date: string; // YYYY-MM-DD
  op_time: string | null; // HH:MM:SS
  seq: number; // increments only on insert
  type: OperationType;
  ticker: string | null; // caller resolves to instrument_id
  quantity: string | null;
  price: string | null;
  amount: string; // absolute, scale-preserving
  currency: string;
  dividend_gross: string | null;
  tax: string | null;
  comment: string | null;
  source: "finam_csv";
  source_hash: string;
}

export interface FinamRowError {
  row: number; // 1-based spreadsheet row (data starts at 2)
  error: string;
}

export interface FinamParseResult {
  rows: FinamParsedOperation[];
  rows_total: number;
  rows_inserted: number;
  rows_skipped: number;
  rows_failed: number;
  errors: FinamRowError[];
}

export interface FinamParseOptions {
  /** Stored source hashes of the target account — duplicates are skipped. */
  existingHashes?: Iterable<string>;
}

/** Decode utf-8-sig (strip BOM) from string or bytes. */
function decodeUtf8Sig(content: string | Uint8Array): string {
  const text =
    typeof content === "string" ? content : new TextDecoder("utf-8").decode(content);
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/**
 * Parse a Finam broker CSV. Mirrors `import_finam_csv` minus the DB concerns:
 * header validation, per-row parsing with error collection, occurrence-aware
 * dedup hashing. Throws FinamError for header-level problems ("CSV has no
 * header" / "Missing CSV columns: ..."); row-level problems are collected.
 */
export async function parseFinamCsv(
  content: string | Uint8Array,
  opts: FinamParseOptions = {},
): Promise<FinamParseResult> {
  const text = decodeUtf8Sig(content);
  const { fieldnames, data } = toDictRows(parseCsvRows(text));
  if (fieldnames.length === 0) {
    throw new FinamError("CSV has no header");
  }
  const headers = fieldnames.map((h) => h.trim());
  const missing = EXPECTED_HEADERS.filter((h) => !headers.includes(h));
  if (missing.length > 0) {
    throw new FinamError(`Missing CSV columns: ${missing.join(", ")}`);
  }

  const existing = new Set(opts.existingHashes ?? []);
  const occurrence = new Map<string, number>();
  /** Occurrence counter for the empty-ticker legacy hash variant (see below). */
  const legacyOccurrence = new Map<string, number>();
  const rows: FinamParsedOperation[] = [];
  const errors: FinamRowError[] = [];
  let seq = 0;
  let rowsTotal = 0;
  let rowsInserted = 0;
  let rowsSkipped = 0;
  let rowsFailed = 0;

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    const rowNum = i + 2; // enumerate(reader, start=2)
    rowsTotal += 1;
    try {
      const opName = (row["Операция"] ?? "").trim();
      const fullName = (row["Полное наименование операции"] ?? "").trim();
      const opType = mapOperationType(opName, fullName);
      const opDate = parseFinamDate(row["Дата"] ?? "");
      const opTime = parseFinamTime(row["Время"]);
      const rawTicker = normalizeTicker(row["Тикер"]);
      const amount = parseDec(row["Объем транзакции"]);
      const qty = parseDec(row["Количество"]);
      const price = parseDec(row["Цена за штуку"]);
      const currency = ((row["Валюта"] || "RUB").trim()) || "RUB";
      const comment = (row["Комментарий"] ?? "").trim() || null;

      if (amount === null) {
        throw new FinamError("Missing amount");
      }
      const absAmount = pyAbs(amount);

      let dividendGross: PyDecimal | null = null;
      let tax: PyDecimal | null = null;
      let ticker = rawTicker;
      let commentTicker: string | null = null; // set when the comment (not the column) supplied the ticker
      if (opType === "dividend") {
        const parsed = parseDividendComment(comment);
        if (ticker === null) {
          ticker = parsed.ticker;
          commentTicker = parsed.ticker;
        }
        dividendGross = parsed.gross;
        tax = parsed.tax;
      }

      const hashParts = [
        opDate,
        opTime ?? "",
        opName,
        fullName,
        ticker ?? "",
        pyStr(absAmount),
        pyTruthy(qty) ? pyStr(qty) : "",
        pyTruthy(price) ? pyStr(price) : "",
        comment ?? "",
      ];
      const baseKey = hashParts.join("|");
      const occ = (occurrence.get(baseKey) ?? 0) + 1;
      occurrence.set(baseKey, occ);
      const sourceHash = await rowSourceHash(hashParts, occ);

      if (existing.has(sourceHash)) {
        rowsSkipped += 1;
        continue;
      }

      // Legacy-import dedup: rows imported before the issuer-matching fix
      // hashed comment-derived dividends with an EMPTY ticker part (comma-form
      // comments did not parse back then). Check that variant too, so
      // re-importing the same legacy export skips instead of duplicating.
      if (commentTicker !== null) {
        const legacyParts = [...hashParts];
        legacyParts[4] = "";
        const legacyKey = legacyParts.join("|");
        const occLegacy = (legacyOccurrence.get(legacyKey) ?? 0) + 1;
        legacyOccurrence.set(legacyKey, occLegacy);
        const legacyHash = await rowSourceHash(legacyParts, occLegacy);
        if (existing.has(legacyHash)) {
          rowsSkipped += 1;
          continue;
        }
      }

      rows.push({
        op_date: opDate,
        op_time: opTime,
        seq,
        type: opType,
        ticker,
        quantity: qty !== null ? pyStr(qty) : null,
        price: price !== null ? pyStr(price) : null,
        amount: pyStr(absAmount),
        currency,
        dividend_gross: dividendGross !== null ? pyStr(dividendGross) : null,
        tax: tax !== null ? pyStr(tax) : null,
        comment,
        source: "finam_csv",
        source_hash: sourceHash,
      });
      existing.add(sourceHash);
      rowsInserted += 1;
      seq += 1;
    } catch (exc) {
      rowsFailed += 1;
      errors.push({ row: rowNum, error: exc instanceof Error ? exc.message : String(exc) });
    }
  }

  return { rows, rows_total: rowsTotal, rows_inserted: rowsInserted, rows_skipped: rowsSkipped, rows_failed: rowsFailed, errors };
}

/** ImportBatchRecord.errors is string[] — serialize {row, error} dicts. */
export function formatImportErrors(errors: FinamRowError[]): string[] {
  return errors.map((e) => `row ${e.row}: ${e.error}`);
}