/**
 * Port of backend/app/services/formulas.py — Excel-like formula evaluation
 * for receivable/account valuation. No eval/Function anywhere; pure
 * tokenizer + recursive-descent parser over a small grammar.
 *
 * Supported:
 *   БС / FV(rate; nper; pmt; pv; type)
 *   ДНЕЙ / DAYS(end; start)
 *   ASOF / $ASOF / TODAY / cell refs like $F29  → as_of date
 *   date literals "YYYY.MM.DD" / "YYYY-MM-DD"
 *   arithmetic + - * / and percent (10% → 0.1)
 *   argument separators `;` or `,`
 */
import {
  type PyDecimal,
  pyAdd,
  pyDiv,
  pyMul,
  pyNeg,
  pyPowInt,
  pySub,
  pyDecimal,
} from "./decimal";

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormulaError";
  }
}

/** A parsed date (calendar day), distinct from numbers in the AST. */
export interface FormulaDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

type Node = PyDecimal | FormulaDate;

// Excel cell refs like $F29 are treated as the capital as-of date.
const CELL_REF = /^\$?[A-Za-z]+\d+$/;
const DATE_LITERAL = /^"\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}"$/;

interface Tok {
  kind: "sym" | "str" | "num" | "id";
  value: string;
}

/** JS Date (UTC) for a FormulaDate — used for day arithmetic. */
function toDate(d: FormulaDate): Date {
  return new Date(Date.UTC(d.year, d.month - 1, d.day));
}

function isDate(value: Node): value is FormulaDate {
  return typeof (value as FormulaDate).year === "number";
}

function parseDateLiteral(raw: string): FormulaDate {
  const body = raw
    .trim()
    .replace(/^"+|"+$/g, "")
    .replace(/\//g, ".")
    .replace(/-/g, ".");
  const parts = body.split(".");
  if (parts.length !== 3) {
    throw new FormulaError(`Invalid date literal: ${raw}`);
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  // Python `date(year, month, day)` raises a raw ValueError here (year < 1 or
  // month/day out of range, e.g. Feb 30); FormulaError subclasses ValueError
  // there, so normalizing to FormulaError keeps parity.
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1 ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new FormulaError(`Invalid date literal: ${raw}`);
  }
  return { year, month, day };
}

function excelFv(
  rate: PyDecimal,
  nper: PyDecimal,
  pmt: PyDecimal,
  pv: PyDecimal,
  typ: PyDecimal,
): PyDecimal {
  // Excel FV(rate, nper, pmt, pv, type).
  const typI = !typ.v.isZero() ? 1 : 0;
  const one = pyDecimal("1");
  if (rate.v.isZero()) {
    return pyNeg(pyAdd(pv, pyMul(pmt, nper)));
  }
  // Python `(1 + rate) ** nper`: integral nper keeps the exact scale
  // (exp = n * scale); fractional nper falls back to the 28-digit context.
  const onePlusRate = pyAdd(one, rate);
  const growth: PyDecimal = nper.v.isInteger()
    ? pyPowInt(onePlusRate, nper.v.toNumber())
    : { v: onePlusRate.v.pow(nper.v), exp: 0 };
  // -(pv * growth + pmt * (1 + rate * typ_i) * (growth - 1) / rate)
  const pmtFactor = pyMul(pmt, pyAdd(one, pyMul(rate, pyDecimal(String(typI)))));
  const inner = pyAdd(pyMul(pv, growth), pyDiv(pyMul(pmtFactor, pySub(growth, one)), rate));
  return pyNeg(inner);
}

function excelDays(end: FormulaDate, start: FormulaDate): PyDecimal {
  const days = Math.round((toDate(end).getTime() - toDate(start).getTime()) / 86_400_000);
  return pyDecimal(String(days));
}

export interface EvaluateOptions {
  asOf: FormulaDate;
}

/**
 * Evaluate a small Excel-like formula used for receivable valuation.
 * Returns a scale-preserving decimal (pyStr() reproduces Python str(Decimal)).
 */
export function evaluateFormula(expression: string, opts: EvaluateOptions): PyDecimal {
  let text = (expression ?? "").trim();
  if (!text) {
    throw new FormulaError("Empty formula");
  }
  if (text.startsWith("=")) {
    text = text.slice(1).trim();
  }

  const tokens = tokenize(text);
  const parser = new Parser(tokens, opts.asOf);
  const value = parser.parseExpression();
  if (parser.pos !== tokens.length) {
    throw new FormulaError(`Unexpected token near: ${tokens[parser.pos].value}`);
  }
  if (isDate(value)) {
    throw new FormulaError("Formula must evaluate to a number");
  }
  return value;
}

export function validateFormula(
  expression: string,
  opts?: { asOf?: FormulaDate },
): PyDecimal {
  return evaluateFormula(expression, { asOf: opts?.asOf ?? todayDate() });
}

export function todayDate(): FormulaDate {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function tokenize(text: string): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ("+-*/()%;,".includes(ch)) {
      tokens.push({ kind: "sym", value: ch });
      i += 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') {
        j += 1;
      }
      if (j >= n) {
        throw new FormulaError("Unterminated string literal");
      }
      tokens.push({ kind: "str", value: text.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < n && /[0-9]/.test(text[i + 1]))) {
      let j = i + 1;
      while (j < n && (/[0-9]/.test(text[j]) || text[j] === ".")) {
        j += 1;
      }
      tokens.push({ kind: "num", value: text.slice(i, j) });
      i = j;
      continue;
    }
    // Python: isalpha() or "$" or "_" starts an identifier; isalnum() or
    // "$_. " continue it. \p{L}/\p{N} cover Cyrillic names (БС, ДНЕЙ, СЕГОДНЯ).
    if (/[\p{L}_$]/u.test(ch)) {
      let j = i + 1;
      while (j < n && /[\p{L}\p{N}_$.]/u.test(text[j])) {
        j += 1;
      }
      tokens.push({ kind: "id", value: text.slice(i, j) });
      i = j;
      continue;
    }
    throw new FormulaError(`Unexpected character: ${ch}`);
  }
  return tokens;
}

class Parser {
  pos = 0;

  constructor(
    private readonly tokens: Tok[],
    private readonly asOf: FormulaDate,
  ) {}

  peek(): Tok | null {
    if (this.pos >= this.tokens.length) {
      return null;
    }
    return this.tokens[this.pos];
  }

  consume(kind?: string, value?: string): Tok {
    const tok = this.peek();
    if (tok === null) {
      throw new FormulaError("Unexpected end of formula");
    }
    if (kind !== undefined && tok.kind !== kind) {
      throw new FormulaError(`Expected ${kind}, got ${tok.value}`);
    }
    if (value !== undefined && tok.value !== value) {
      throw new FormulaError(`Expected ${value}, got ${tok.value}`);
    }
    this.pos += 1;
    return tok;
  }

  matchSym(...values: string[]): boolean {
    const tok = this.peek();
    if (tok && tok.kind === "sym" && values.includes(tok.value)) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  parseExpression(): Node {
    return this.parseAdd();
  }

  private parseAdd(): Node {
    let left = this.parseMul();
    for (;;) {
      if (this.matchSym("+")) {
        const right = this.parseMul();
        left = pyAdd(asNumber(left), asNumber(right));
      } else if (this.matchSym("-")) {
        const right = this.parseMul();
        left = pySub(asNumber(left), asNumber(right));
      } else {
        break;
      }
    }
    return left;
  }

  private parseMul(): Node {
    let left = this.parseUnary();
    for (;;) {
      if (this.matchSym("*")) {
        const right = this.parseUnary();
        left = pyMul(asNumber(left), asNumber(right));
      } else if (this.matchSym("/")) {
        const right = this.parseUnary();
        const denom = asNumber(right);
        if (denom.v.isZero()) {
          throw new FormulaError("Division by zero");
        }
        left = pyDiv(asNumber(left), denom);
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): Node {
    if (this.matchSym("+")) {
      return asNumber(this.parseUnary());
    }
    if (this.matchSym("-")) {
      return pyNeg(asNumber(this.parseUnary()));
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Node {
    const value = this.parsePrimary();
    if (this.matchSym("%")) {
      return pyDiv(asNumber(value), pyDecimal("100"));
    }
    return value;
  }

  private parsePrimary(): Node {
    const tok = this.peek();
    if (tok === null) {
      throw new FormulaError("Unexpected end of formula");
    }

    if (tok.kind === "num") {
      this.pos += 1;
      // The tokenizer allows stray dots ("1.2.3"); Python's Decimal(...)
      // rejects those with InvalidOperation → FormulaError here.
      if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(tok.value)) {
        throw new FormulaError(`Invalid number: ${tok.value}`);
      }
      return pyDecimal(tok.value);
    }

    if (tok.kind === "str") {
      this.pos += 1;
      if (!DATE_LITERAL.test(tok.value)) {
        throw new FormulaError(`Unsupported string literal: ${tok.value}`);
      }
      return parseDateLiteral(tok.value);
    }

    if (tok.kind === "id") {
      const name = tok.value;
      this.pos += 1;
      if (this.matchSym("(")) {
        return this.callFunction(name);
      }
      return this.resolveIdentifier(name);
    }

    if (this.matchSym("(")) {
      const value = this.parseExpression();
      this.consume("sym", ")");
      return value;
    }

    throw new FormulaError(`Unexpected token: ${tok.value}`);
  }

  private resolveIdentifier(name: string): FormulaDate {
    const key = name.toUpperCase();
    if (["ASOF", "$ASOF", "TODAY", "СЕГОДНЯ"].includes(key) || CELL_REF.test(name)) {
      return this.asOf;
    }
    throw new FormulaError(`Unknown identifier: ${name}`);
  }

  private callFunction(name: string): Node {
    const args = this.parseArgs();
    const key = name.toUpperCase();
    if (["БС", "FV", "BS"].includes(key)) {
      return this.callFv(args);
    }
    if (["ДНЕЙ", "DAYS", "DAY"].includes(key)) {
      return this.callDays(args);
    }
    throw new FormulaError(`Unknown function: ${name}`);
  }

  private parseArgs(): Node[] {
    const args: Node[] = [];
    if (this.matchSym(")")) {
      return args;
    }
    for (;;) {
      args.push(this.parseExpression());
      if (this.matchSym(";") || this.matchSym(",")) {
        continue;
      }
      this.consume("sym", ")");
      break;
    }
    return args;
  }

  private callFv(args: Node[]): PyDecimal {
    if (args.length < 3 || args.length > 5) {
      throw new FormulaError("БС/FV expects 3 to 5 arguments");
    }
    const rate = asNumber(args[0]);
    const nper = asNumber(args[1]);
    const pmt = asNumber(args[2]);
    const zero = pyDecimal("0");
    const pv = args.length > 3 ? asNumber(args[3]) : zero;
    const typ = args.length > 4 ? asNumber(args[4]) : zero;
    return excelFv(rate, nper, pmt, pv, typ);
  }

  private callDays(args: Node[]): PyDecimal {
    if (args.length !== 2) {
      throw new FormulaError("DAYS expects 2 arguments");
    }
    const end = asDate(args[0]);
    const start = asDate(args[1]);
    return excelDays(end, start);
  }
}

function asNumber(value: Node): PyDecimal {
  if (isDate(value)) {
    throw new FormulaError("Expected a number, got a date");
  }
  return value;
}

function asDate(value: Node): FormulaDate {
  if (isDate(value)) {
    return value;
  }
  throw new FormulaError("Expected a date");
}