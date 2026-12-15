/**
 * Python-parity tests for balancesCsv.ts.
 *
 * Ground truth was probed against the backend runtime (Python 3.12.13 +
 * Postgres Numeric(20,8)): exact `str(InvalidOperation)`, `date.fromisoformat`
 * messages and check order, Decimal underscore grammar, round-half-away-from-
 * zero quantization, unsigned zero, overflow boundary and wording.
 */
import { describe, it, expect } from "vitest";
import {
  pyStrip,
  pySplitLines,
  pyParseIsoDate,
  parseAmountCell,
  parseBalancesCsv,
  formatBalancesErrors,
  formatExportAmount,
  buildBalancesCsv,
  balancesExportFilename,
  DECIMAL_CONVERSION_ERROR,
  AMOUNT_OVERFLOW_ERROR,
  BALANCES_TEMPLATE_CSV,
} from "../balancesCsv";

describe("pyStrip / pySplitLines", () => {
  it("strips Python whitespace set (not U+FEFF)", () => {
    expect(pyStrip("  a b  ")).toBe("a b");
    expect(pyStrip("\t5\n")).toBe("5");
    expect(pyStrip("\uFEFFx")).toBe("\uFEFFx");
  });

  it("splits on Python line boundaries incl. \\v \\f \\x1c \\x85", () => {
    expect(pySplitLines("a\nb\r\nc")).toEqual(["a", "b", "c"]); // \r\n → \n pre-pass
    expect(pySplitLines("a\vb\fc\u0085d")).toEqual(["a", "b", "c", "d"]);
    expect(pySplitLines("a\u2028b\u2029c")).toEqual(["a", "b", "c"]);
  });
});

describe("pyParseIsoDate (Python 3.12 date.fromisoformat, plain forms)", () => {
  it("accepts extended and basic forms", () => {
    expect(pyParseIsoDate("2026-01-02")).toEqual({ ok: true, iso: "2026-01-02" });
    expect(pyParseIsoDate("20260102")).toEqual({ ok: true, iso: "2026-01-02" });
  });

  it("rejects other shapes with the exact message", () => {
    expect(pyParseIsoDate("2026-1-2")).toEqual({ ok: false, error: "Invalid isoformat string: '2026-1-2'" });
    expect(pyParseIsoDate("2026/W01-1")).toEqual({ ok: false, error: "Invalid isoformat string: '2026/W01-1'" });
  });

  it("checks components in CPython order: year → month → day", () => {
    expect(pyParseIsoDate("0000-01-32")).toEqual({ ok: false, error: "year 0 is out of range" });
    expect(pyParseIsoDate("2026-13-32")).toEqual({ ok: false, error: "month must be in 1..12" });
    expect(pyParseIsoDate("0000-13-01")).toEqual({ ok: false, error: "year 0 is out of range" });
    expect(pyParseIsoDate("2026-02-30")).toEqual({ ok: false, error: "day is out of range for month" });
    expect(pyParseIsoDate("2024-02-29").ok).toBe(true); // leap
    expect(pyParseIsoDate("2023-02-29")).toEqual({ ok: false, error: "day is out of range for month" });
  });
});

describe("parseAmountCell (Decimal() + Numeric(20,8))", () => {
  it("quantizes to scale 8, ties away from zero (Postgres semantics)", () => {
    expect(parseAmountCell("1000")).toEqual({ ok: true, amount: "1000.00000000" });
    expect(parseAmountCell("1500.50")).toEqual({ ok: true, amount: "1500.50000000" });
    expect(parseAmountCell("0.000000005")).toEqual({ ok: true, amount: "0.00000001" });
    expect(parseAmountCell("-0.123456785")).toEqual({ ok: true, amount: "-0.12345679" });
    expect(parseAmountCell("0.000000004")).toEqual({ ok: true, amount: "0.00000000" });
  });

  it("drops the sign on zero (Postgres '-0'::numeric(20,8) → '0E-8')", () => {
    expect(parseAmountCell("-0")).toEqual({ ok: true, amount: "0.00000000" });
    expect(parseAmountCell("-0.000000001")).toEqual({ ok: true, amount: "0.00000000" });
  });

  it("accepts the Python Decimal grammar incl. underscores anywhere", () => {
    expect(parseAmountCell("1_000")).toEqual({ ok: true, amount: "1000.00000000" });
    expect(parseAmountCell("_10")).toEqual({ ok: true, amount: "10.00000000" });
    expect(parseAmountCell("1_._0")).toEqual({ ok: true, amount: "1.00000000" }); // Python: Decimal('1_._0') → 1.0
    expect(parseAmountCell("1e2_3")).toEqual({ ok: false, kind: "overflow" }); // Python: 1E+23, exceeds Numeric(20,8)
    expect(parseAmountCell("+5")).toEqual({ ok: true, amount: "5.00000000" });
    expect(parseAmountCell(".5")).toEqual({ ok: true, amount: "0.50000000" });
    expect(parseAmountCell("00.50")).toEqual({ ok: true, amount: "0.50000000" });
    expect(parseAmountCell(" 5 ")).toEqual({ ok: true, amount: "5.00000000" });
  });

  it("rejects ConversionSyntax inputs with the exact class-list string", () => {
    for (const bad of ["1,5", "", "abc", "1.2.3", ".", "inf", "nan", "1e", "5--"]) {
      expect(parseAmountCell(bad)).toEqual({ ok: false, kind: "conversion" });
    }
    expect(DECIMAL_CONVERSION_ERROR).toBe("[<class 'decimal.ConversionSyntax'>]");
  });

  it("rejects Numeric(20,8) overflow with the Postgres wording", () => {
    expect(parseAmountCell("1000000000000")).toEqual({ ok: false, kind: "overflow" });
    expect(parseAmountCell("-999999999999.99999999")).toEqual({ ok: true, amount: "-999999999999.99999999" });
    // rounds UP into the forbidden range → overflow
    expect(parseAmountCell("999999999999.999999995")).toEqual({ ok: false, kind: "overflow" });
    expect(AMOUNT_OVERFLOW_ERROR).toContain("must round to an absolute value less than 10^12");
  });
});

describe("parseBalancesCsv", () => {
  it("parses the template with BOM strip and scale-8 amounts", () => {
    const result = parseBalancesCsv(BALANCES_TEMPLATE_CSV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rowCount).toBe(3);
    expect(result.rows).toEqual([
      { date: "2026-01-01", amount: "1000.00000000" },
      { date: "2026-01-02", amount: "1500.50000000" },
      { date: "2026-01-03", amount: "2000.75000000" },
    ]);
    expect(result.errors).toEqual([]);
  });

  it("strips blank lines and lowercases/trims headers", () => {
    const result = parseBalancesCsv("\n  DATE ; Amount  \n\n20260101;7\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toEqual([{ date: "2026-01-01", amount: "7.00000000" }]);
  });

  it("finds 'date' before 'amount' when columns are reordered", () => {
    const result = parseBalancesCsv("amount;date\n5;2026-01-01\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toEqual([{ date: "2026-01-01", amount: "5.00000000" }]);
  });

  it("fatal: empty file", () => {
    expect(parseBalancesCsv("")).toEqual({ ok: false, error: "Empty file" });
    expect(parseBalancesCsv(new Uint8Array(0))).toEqual({ ok: false, error: "Empty file" });
  });

  it("fatal: header without data row", () => {
    expect(parseBalancesCsv("date;amount\n")).toEqual({
      ok: false,
      error: "CSV must have a header row and at least one data row",
    });
  });

  it("fatal: missing columns, 'date' reported first", () => {
    expect(parseBalancesCsv("foo;bar\n1;2\n")).toEqual({
      ok: false,
      error: "CSV must include 'date' and 'amount' columns: 'date' is not in list",
    });
    expect(parseBalancesCsv("date;foo\n2026-01-01;2\n")).toEqual({
      ok: false,
      error: "CSV must include 'date' and 'amount' columns: 'amount' is not in list",
    });
  });

  it("row errors: too few columns, then date before amount", () => {
    const result = parseBalancesCsv("date;amount\n2026-01-01\nabc;1\nnope;xyz\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.errors).toEqual([
      { row: 2, error: "Expected at least 2 columns" },
      { row: 3, error: "Invalid isoformat string: 'abc'" },
      { row: 4, error: "Invalid isoformat string: 'nope'" },
    ]);
    // date failure skips the amount parse: rows 3–4 have bad amounts too, only date reported
    expect(result.rows).toEqual([]);
  });

  it("row errors: amount ConversionSyntax and overflow are distinguished", () => {
    const result = parseBalancesCsv(`date;amount\n2026-01-01;abc\n2026-01-02;1e13\n2026-01-03;42\n`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.errors).toEqual([
      { row: 2, error: DECIMAL_CONVERSION_ERROR },
      { row: 3, error: AMOUNT_OVERFLOW_ERROR },
    ]);
    expect(result.rows).toEqual([{ date: "2026-01-03", amount: "42.00000000" }]);
    expect(result.rowCount).toBe(3); // rows_total counts every data line
  });
});

describe("formatBalancesErrors", () => {
  it("serializes {row, error} dicts to backend-style strings", () => {
    expect(formatBalancesErrors([{ row: 2, error: "x" }, { row: 5, error: "y" }])).toEqual([
      "row 2: x",
      "row 5: y",
    ]);
  });
});

describe("export formatting", () => {
  it("_format_amount: :f + trailing-zero strip with '0' fallback", () => {
    expect(formatExportAmount("1000.50000000")).toBe("1000.5");
    expect(formatExportAmount("2000.00000000")).toBe("2000");
    expect(formatExportAmount("0.00000000")).toBe("0");
    expect(formatExportAmount("0")).toBe("0");
    expect(formatExportAmount("-1500.50")).toBe("-1500.5");
    expect(formatExportAmount("0.10000000")).toBe("0.1");
    expect(formatExportAmount("100")).toBe("100");
  });

  it("buildBalancesCsv: BOM prefix, header, \\n joins, no trailing newline", () => {
    const csv = buildBalancesCsv([
      {
        date: "2026-01-02",
        amount: "1500.50000000",
        account_name: "Broker",
        parent_name: null,
        currency: "RUB",
        kind: "broker",
        note: "note; with semicolon kept as-is",
      },
    ]);
    expect(csv).toBe(
      "\uFEFFdate;amount;account_name;parent_name;currency;kind;note\n" +
        "2026-01-02;1500.5;Broker;;RUB;broker;note; with semicolon kept as-is",
    );
    expect(csv.endsWith("\n")).toBe(false);
  });

  it("filename rule: per-account vs. all", () => {
    expect(balancesExportFilename("acc-1")).toBe("balances.csv");
    expect(balancesExportFilename(null)).toBe("all_balances.csv");
    expect(balancesExportFilename("")).toBe("all_balances.csv"); // Python falsy
  });
});

describe("BALANCES_TEMPLATE_CSV", () => {
  it("matches the backend static file bytes exactly", () => {
    expect(BALANCES_TEMPLATE_CSV).toBe(
      "\uFEFFdate;amount\n2026-01-01;1000.00\n2026-01-02;1500.50\n2026-01-03;2000.75\n",
    );
  });
});