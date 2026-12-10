/**
 * Balance CSV import/export — pure port of the backend's
 * `POST /api/imports/balances` parsing (`backend/app/api/imports.py`),
 * `GET /api/balances/export` (`backend/app/api/balances.py`) and the
 * template file (`backend/app/static/import_balances_template.csv`).
 *
 * Parity notes (Python 3.12 ground truth, probe-verified):
 * - `Decimal(text)` failures stringify as `"[<class 'decimal.ConversionSyntax'>]"`
 *   (the raised exception carries a list-of-classes arg, not an empty message).
 * - Underscores are accepted anywhere Python's Decimal tolerates them
 *   (`1_000`, `1__0`, `_10`, `1_._0`, `1e2_3` all parse) — stripping all "_"
 *   before validation reproduces every probed case.
 * - `inf`/`nan` parse in Python but cannot be stored in `Numeric(20, 8)`;
 *   here they are rejected as ConversionSyntax (accepted divergence — the
 *   backend 500s on them anyway).
 * - Amounts are quantized to `Numeric(20, 8)` semantics: scale 8, ties away
 *   from zero, sign dropped on zero (`-0` → `0E-8`), overflow (|v| >= 1e12)
 *   is a row error. The backend raises `numeric field overflow` (SQLSTATE
 *   22003 = `DataError`, NOT caught by its per-row `IntegrityError` handler)
 *   → 500; the client records the Postgres message per-row instead —
 *   accepted divergence (probe-verified wording: "A field with precision 20,
 *   scale 8 must round to an absolute value less than 10^12.").
 * - Invalid UTF-8 bytes: Python raises `UnicodeDecodeError` → 500; JS
 *   `TextDecoder` substitutes U+FFFD — accepted divergence.
 * - `date.fromisoformat` accepts only `YYYY-MM-DD` and `YYYYMMDD`; week dates
 *   (`2026-W01-1`) and ordinal dates (`2026-335`) are rejected (accepted
 *   divergence — Python 3.12 accepts them, the template never produces them).
 */

import { Decimal } from "decimal.js";

/** Matches the backend's upsert: `Numeric(20, 8)` allows 12 integer digits. */
const NUMERIC_OVERFLOW_LIMIT = new Decimal("1e12");
const QUANTIZE_SCALE = 8;

/** Exact `str(InvalidOperation)` from `Decimal(text)` parse failures. */
export const DECIMAL_CONVERSION_ERROR = "[<class 'decimal.ConversionSyntax'>]";

/** Per-row error for `Numeric(20, 8)` field overflow (Postgres message text). */
export const AMOUNT_OVERFLOW_ERROR =
  "numeric field overflow: A field with precision 20, scale 8 must round to an absolute value less than 10^12.";

/** Exact bytes of `backend/app/static/import_balances_template.csv`. */
export const BALANCES_TEMPLATE_CSV =
  "\uFEFFdate;amount\n2026-01-01;1000.00\n2026-01-02;1500.50\n2026-01-03;2000.75\n";

// ---------------------------------------------------------------------------
// Python-parity text primitives
// ---------------------------------------------------------------------------

/**
 * CPython `str.isspace()` set (what `str.strip()` removes). Note: includes
 * \x1c-\x1f and \x85, which JS `trim()` does not; excludes \uFEFF, which
 * JS `trim()` does remove.
 */
const PY_WS_CLASS = "\\t\\n\\v\\f\\r \\x1c\\x1d\\x1e\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const PY_STRIP_RE = new RegExp(`^[${PY_WS_CLASS}]+|[${PY_WS_CLASS}]+$`, "g");

/** Python `str.strip()` (Unicode-whitespace aware). */
export function pyStrip(s: string): string {
  return s.replace(PY_STRIP_RE, "");
}

/**
 * Python `str.splitlines()`: splits on \n, \r, \r\n, \v, \f, \x1c, \x1d,
 * \x1e, \x85, \u2028, \u2029. (\x1f is NOT a boundary.) Empty segments from
 * \r\n are kept here — callers filter like the backend does.
 */
export function pySplitLines(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/);
}

/** Strip a utf-8-sig BOM (JS has no automatic BOM handling like Python). */
function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

// ---------------------------------------------------------------------------
// Date parsing — Python 3.12 `date.fromisoformat` (plain forms only)
// ---------------------------------------------------------------------------

export type PyDateResult =
  | { ok: true; iso: string }
  | { ok: false; error: string };

function daysInMonth(year: number, month: number): number {
  const lengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return lengths[month - 1];
}

/** Component validation in CPython order: year, then month, then day. */
function validateDateParts(yearStr: string, monthStr: string, dayStr: string): PyDateResult {
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);
  if (year <= 0) {
    return { ok: false, error: "year 0 is out of range" };
  }
  if (month < 1 || month > 12) {
    return { ok: false, error: "month must be in 1..12" };
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    return { ok: false, error: "day is out of range for month" };
  }
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { ok: true, iso };
}

const EIGHT_DIGITS = /^\d{8}$/;
const EXTENDED_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `date.fromisoformat` for the two plain forms Python 3.12 accepts:
 * basic `YYYYMMDD` (exactly 8 digits) and extended `YYYY-MM-DD` (exactly
 * 10 chars with `-` at 4 and 7). Everything else raises
 * `Invalid isoformat string: '<raw>'`.
 */
export function pyParseIsoDate(raw: string): PyDateResult {
  if (raw.length === 8 && EIGHT_DIGITS.test(raw)) {
    return validateDateParts(raw.slice(0, 4), raw.slice(4, 6), raw.slice(6, 8));
  }
  if (raw.length === 10 && EXTENDED_DATE.test(raw)) {
    return validateDateParts(raw.slice(0, 4), raw.slice(5, 7), raw.slice(8, 10));
  }
  return { ok: false, error: `Invalid isoformat string: '${raw}'` };
}

// ---------------------------------------------------------------------------
// Amount parsing — Python `Decimal(text)` + Numeric(20, 8) storage
// ---------------------------------------------------------------------------

/** Python `Decimal` grammar (post-underscore-strip): sign, digits/dot, exponent. */
const PY_DEC_STRICT = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

/** Precision bump so quantization is exact even for long source decimals. */
const QUANTIZE_PRECISION = 60;

export type AmountParseResult =
  | { ok: true; amount: string }
  | { ok: false; kind: "conversion" | "overflow" };

/**
 * Parse a CSV amount cell exactly like `Decimal(cell)` + `Numeric(20, 8)`
 * insert: quantized scale-8 string (unsigned zero) on success, or the failure
 * kind (`conversion` = ConversionSyntax, `overflow` = Numeric(20, 8) range).
 */
export function parseAmountCell(raw: string): AmountParseResult {
  // Python's Decimal accepts "_" between digits anywhere it scanned them
  // (probed: `1__0`, `_10`, `1_._0`, `1e2_3`); stripping all underscores
  // reproduces every case. `inf`/`nan` words are rejected (divergence).
  const text = pyStrip(raw).replace(/_/g, "");
  if (!PY_DEC_STRICT.test(text)) {
    return { ok: false, kind: "conversion" };
  }
  const prev = Decimal.precision;
  Decimal.set({ precision: QUANTIZE_PRECISION });
  try {
    const q = new Decimal(text).toDecimalPlaces(QUANTIZE_SCALE, Decimal.ROUND_HALF_UP);
    if (q.abs().gte(NUMERIC_OVERFLOW_LIMIT)) {
      return { ok: false, kind: "overflow" }; // Numeric(20, 8) field overflow
    }
    // Postgres renders '-0'::numeric(20,8) as '0E-8' — zero loses its sign.
    if (q.isZero()) {
      return { ok: true, amount: `0.${"0".repeat(QUANTIZE_SCALE)}` };
    }
    return {
      ok: true,
      amount: `${q.isNeg() ? "-" : ""}${q.abs().toFixed(QUANTIZE_SCALE)}`,
    };
  } catch {
    return { ok: false, kind: "conversion" };
  } finally {
    Decimal.set({ precision: prev });
  }
}

// ---------------------------------------------------------------------------
// CSV import parse — port of `import_balances` request handling
// ---------------------------------------------------------------------------

export interface BalancesCsvRow {
  /** ISO `YYYY-MM-DD`. */
  date: string;
  /** Numeric(20, 8)-equivalent stored string, e.g. `"1000.00000000"`. */
  amount: string;
}

export interface BalancesRowError {
  /** 1-based line number counting the header as line 1 (backend convention). */
  row: number;
  error: string;
}

export type BalancesParseResult =
  | {
      ok: true;
      rows: BalancesCsvRow[];
      errors: BalancesRowError[];
      /** Data-row count (`rows_total`): every non-empty line after the header. */
      rowCount: number;
    }
  | { ok: false; error: string };

/** Python `list.index` message for a missing header column. */
function notInList(name: string): string {
  return `'${name}' is not in list`;
}

/**
 * Parse a balances CSV upload. Fatal errors ("Empty file", header problems)
 * return `{ ok: false }` (the backend's 400s); per-row problems are collected
 * in `errors` exactly like the backend's `errors` list.
 */
export function parseBalancesCsv(content: string | Uint8Array): BalancesParseResult {
  if (content instanceof Uint8Array && content.length === 0) {
    return { ok: false, error: "Empty file" };
  }
  const text =
    typeof content === "string" ? content : new TextDecoder("utf-8").decode(content);
  if (typeof content === "string" && text === "") {
    return { ok: false, error: "Empty file" };
  }

  // utf-8-sig decode + strip/filter blank lines
  const lines = pySplitLines(stripBom(text))
    .map(pyStrip)
    .filter((line) => line !== "");

  if (lines.length < 2) {
    return { ok: false, error: "CSV must have a header row and at least one data row" };
  }

  const headers = lines[0].split(";").map((h) => pyStrip(h).toLowerCase());
  const dateIdx = headers.indexOf("date");
  const amountIdx = dateIdx >= 0 ? headers.indexOf("amount") : -1;
  if (dateIdx < 0 || amountIdx < 0) {
    const missing = dateIdx < 0 ? "date" : "amount";
    return {
      ok: false,
      error: `CSV must include 'date' and 'amount' columns: ${notInList(missing)}`,
    };
  }

  const rows: BalancesCsvRow[] = [];
  const errors: BalancesRowError[] = [];
  const minCols = Math.max(dateIdx, amountIdx) + 1;

  for (let i = 1; i < lines.length; i++) {
    const rowNum = i + 1; // header is line 1
    const cols = lines[i].split(";").map(pyStrip);
    if (cols.length < minCols) {
      errors.push({ row: rowNum, error: `Expected at least ${minCols} columns` });
      continue;
    }
    // Date is parsed before amount; a date failure skips the amount parse.
    const parsedDate = pyParseIsoDate(cols[dateIdx]);
    if (!parsedDate.ok) {
      errors.push({ row: rowNum, error: parsedDate.error });
      continue;
    }
    const amount = parseAmountCell(cols[amountIdx]);
    if (!amount.ok) {
      errors.push({
        row: rowNum,
        error: amount.kind === "overflow" ? AMOUNT_OVERFLOW_ERROR : DECIMAL_CONVERSION_ERROR,
      });
      continue;
    }
    rows.push({ date: parsedDate.iso, amount: amount.amount });
  }

  return { ok: true, rows, errors, rowCount: lines.length - 1 };
}

/** Backend convention: `ImportBatch.errors` dicts → `"row N: message"` strings. */
export function formatBalancesErrors(errors: BalancesRowError[]): string[] {
  return errors.map((e) => `row ${e.row}: ${e.error}`);
}

// ---------------------------------------------------------------------------
// CSV export — port of `export_balances`
// ---------------------------------------------------------------------------

export interface BalanceExportRow {
  date: string;
  /** Any decimal string; rendered with `:f` semantics. */
  amount: string;
  account_name: string | null;
  parent_name: string | null;
  currency: string;
  kind: string;
  note: string | null;
}

/** Backend `_format_amount`: `f"{d:f}"`, strip trailing zeros, `"0"` fallback. */
export function formatExportAmount(raw: string): string {
  const prev = Decimal.precision;
  Decimal.set({ precision: QUANTIZE_PRECISION });
  try {
    let formatted = new Decimal(raw).toFixed(); // Python `:f` — full fixed notation
    if (formatted.includes(".") && formatted !== "0") {
      formatted = formatted.replace(/0+$/, "").replace(/\.$/, "");
    }
    return formatted !== "" ? formatted : "0";
  } finally {
    Decimal.set({ precision: prev });
  }
}

/**
 * Build the export CSV (utf-8-sig: BOM prefix, `\n` line joins, no trailing
 * newline — matches `"\n".join(lines).encode("utf-8-sig")`). Callers pass rows
 * already sorted `date DESC` like the backend's `order_by(date.desc())`.
 */
export function buildBalancesCsv(rows: BalanceExportRow[]): string {
  const lines = ["date;amount;account_name;parent_name;currency;kind;note"];
  for (const r of rows) {
    lines.push(
      `${r.date};${formatExportAmount(r.amount)};` +
        `${r.account_name ? r.account_name : ""};` +
        `${r.parent_name ? r.parent_name : ""};` +
        `${r.currency};${r.kind};${r.note ? r.note : ""}`
    );
  }
  return `\uFEFF${lines.join("\n")}`;
}

/** Backend filename rule: per-account export vs. full export. */
export function balancesExportFilename(accountId: string | null | undefined): string {
  return accountId ? "balances.csv" : "all_balances.csv";
}