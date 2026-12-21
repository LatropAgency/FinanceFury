/**
 * Python-parity decimal helpers.
 *
 * The backend computes with `decimal.Decimal` under the default context
 * (precision 28, ROUND_HALF_EVEN) and serializes via `str(Decimal)`, which
 * PRESERVES the input scale ("1000.00" → "1000.00"). decimal.js strips
 * trailing zeros on `toString()`, so dedup hashes would diverge. This module
 * reproduces Python semantics:
 *
 *   - `parseDec` — the Finam `_parse_decimal` normalization (trim, strip
 *     spaces/thousand separators, comma → dot); returns null for empty or
 *     invalid input, exactly like the Python helper.
 *   - `PyDecimal` — a scale-tracking wrapper: `v` is the decimal.js value,
 *     `exp` is Python's tuple exponent (`as_tuple().exponent`, may be positive
 *     for E-notation inputs), so `pyStr` round-trips like Python `str(Decimal)`.
 *   - `add` / `mul` / `div` — plain decimal.js wrappers under the global
 *     `{precision: 28}` context (matches the Python default context).
 */
import Decimal from "decimal.js";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN });

export { Decimal };

/** Internal working precision for exact intermediates (well above 28). */
const INTERNAL_PRECISION = 60;

/** A scale-preserving decimal, mirroring Python `decimal.Decimal` + `str()`. */
export interface PyDecimal {
  v: Decimal;
  /**
   * Python tuple exponent (`as_tuple().exponent`): -2 for "1000.00", 5 for
   * "1E+5". Can be positive; `pyStr` mirrors CPython's str() rendering rules.
   */
  exp: number;
}

/**
 * Strict Python `Decimal(text)` grammar: optional sign, digits with at most
 * one dot, optional E-notation exponent. (Python also accepts "_" thousand
 * separators — rejected here, Finam never produces them.)
 */
export const STRICT_DEC = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Parse a Python-style decimal string preserving scale, accepting the Finam
 * normalization the backend uses: trim, remove spaces (thousand separators),
 * comma → dot. Returns null for empty/invalid input (like `_parse_decimal`).
 */
export function parseDec(raw: string | null | undefined): PyDecimal | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  // Python: .strip().replace(" ", "").replace(",", ".") — ASCII space only;
  // NBSP/tabs inside the number make Python's Decimal() fail → null.
  const text = String(raw).trim().replace(/ /g, "").replace(/,/g, ".");
  if (text === "" || !STRICT_DEC.test(text)) {
    return null;
  }
  return fromText(text);
}

/** Build a PyDecimal from an already-normalized strict decimal string. */
export function fromText(text: string): PyDecimal {
  const v = new Decimal(text);
  // Python tuple exponent: mantissa fraction digits (negated) + E exponent.
  // "1000.00" → -2, "5." → 0, ".5" → -1, "1E+5" → 5, "1.5E+3" → 2.
  const eMatch = /[eE][+-]?\d+$/.exec(text);
  const ePart = eMatch ? parseInt(eMatch[0].slice(1), 10) : 0;
  const mantissa = eMatch ? text.slice(0, eMatch.index) : text;
  const dot = mantissa.indexOf(".");
  const exp = (dot < 0 ? 0 : -(mantissa.length - dot - 1)) + ePart;
  return { v, exp };
}

/** Exact parse (no Finam normalization), e.g. for formula number tokens. */
export function pyDecimal(text: string): PyDecimal {
  return fromText(text);
}

/** Count significant digits of a decimal.js value (1.2345e-9 → 5, 1234 → 4). */
function significantDigits(d: Decimal): number {
  const digits = d
    .toString()
    .replace(/[-+eE].*$/, "")
    .replace(/\./g, "")
    .replace(/^0+/, "")
    .replace(/0+$/, "");
  return Math.max(1, digits.length);
}

/**
 * Exact Python digit tuple of |v| at exponent `exp`: the integer
 * |v| * 10^(-exp), rendered without leading zeros ("0" for zero). This is
 * what CPython's `as_tuple().digits` holds for exact values.
 */
function coeffDigits(v: Decimal, exp: number): string {
  const coeff = withInternalPrecision(() => v.abs().times(new Decimal(10).pow(-exp)));
  return coeff.isZero() ? "0" : coeff.toFixed(0);
}

/**
 * Python `str(Decimal)` rendering, mirroring CPython:
 *
 *   - scientific notation when the tuple exponent > 0 ("1E+5", "1.00E+4")
 *     or the adjusted exponent (exp + digits - 1) < -6 ("1E-7");
 *   - otherwise plain fixed-point with the tuple exponent ("1000.00", "0.001").
 *
 * The E exponent rendered is the ADJUSTED exponent, e.g. Decimal("1.2345E-7")
 * has tuple exp -11 but str() gives "1.2345E-7". Raw parsed values keep ALL
 * digits (Python Decimal construction is unprecised), so no rounding happens.
 */
export function pyStr(d: PyDecimal): string {
  const v = d.v;
  const sign = v.isNeg() ? "-" : "";
  const digits = coeffDigits(v, d.exp);
  const adjusted = d.exp + digits.length - 1;
  if (d.exp > 0 || adjusted < -6) {
    const mantissa = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
    return `${sign}${mantissa}E${adjusted >= 0 ? `+${adjusted}` : `-${-adjusted}`}`;
  }
  // v.isNeg() also covers "-0" (Python renders Decimal("-0") as "-0").
  return `${sign}${v.abs().toFixed(-d.exp)}`;
}

/** Python truthiness: Decimal("0") and Decimal("0.00") are falsy. */
export function pyTruthy(d: PyDecimal | null): d is PyDecimal {
  return d !== null && !d.v.isZero();
}

function withInternalPrecision<T>(fn: () => T): T {
  const prev = Decimal.precision;
  Decimal.set({ precision: INTERNAL_PRECISION });
  try {
    return fn();
  } finally {
    Decimal.set({ precision: prev });
  }
}

/** Round an exact value to 28 significant digits (Python context precision). */
function fitPrecision(d: Decimal): Decimal {
  return significantDigits(d) > 28 ? d.toSignificantDigits(28) : d;
}

function make(v: Decimal, exp: number): PyDecimal {
  return { v: fitPrecision(v), exp };
}

/** Python add: ideal exponent = min(exponents) → keeps the finer scale. */
export function pyAdd(a: PyDecimal, b: PyDecimal): PyDecimal {
  return withInternalPrecision(() => make(a.v.plus(b.v), Math.min(a.exp, b.exp)));
}

/** Python sub: same ideal-exponent rule as add. */
export function pySub(a: PyDecimal, b: PyDecimal): PyDecimal {
  return withInternalPrecision(() => make(a.v.minus(b.v), Math.min(a.exp, b.exp)));
}

/**
 * Python mul: exact coefficient at summed exponents, then `_fix` to the
 * 28-digit context. The digit count Python rounds on includes TRAILING zeros
 * (the tuple keeps them), so e.g. 0.5e-8 × 6.5e12 × 8e9 has a 31-digit
 * coefficient at exp −24 → rounded to 28 digits at exp −21 ("2600000." + 21
 * decimals) even though the value has only two significant digits.
 */
export function pyMul(a: PyDecimal, b: PyDecimal): PyDecimal {
  const neg = a.v.isNeg() !== b.v.isNeg();
  const ca = coeffDigits(a.v, a.exp);
  const cb = coeffDigits(b.v, b.exp);
  return fixResult(BigInt(ca) * BigInt(cb), a.exp + b.exp, neg);
}

/** Python default context precision (`getcontext().prec`). */
const CONTEXT_PRECISION = 28;

/**
 * CPython `_dec_from_triple(sign, coeff, exp)._fix(context)`: round the
 * coefficient to CONTEXT_PRECISION significant digits (half-even — the module
 * sets decimal.js rounding accordingly), shifting the exponent up by the
 * number of dropped digits.
 */
function fixResult(coeff: bigint, exp: number, neg: boolean): PyDecimal {
  const digits = coeff.toString();
  const significant = digits.replace(/^0+(?=\d)/, "").length || 1;
  // True value coeff × 10^exp, computed exactly under internal precision,
  // then rounded to the 28-significant-digit context (half-even) — mirrors
  // CPython _fix, which rounds the digit tuple and bumps the tuple exponent
  // by the dropped digits so the value itself is unchanged.
  let v = withInternalPrecision(() =>
    new Decimal(digits).times(new Decimal(10).pow(exp)),
  );
  let outExp = exp;
  if (significant > CONTEXT_PRECISION) {
    v = v.toSignificantDigits(CONTEXT_PRECISION);
    outExp = exp + (significant - CONTEXT_PRECISION);
  }
  return { v: neg ? v.neg() : v, exp: outExp };
}

/**
 * Python div — a faithful port of CPython `_pydecimal.__truediv__` (the
 * algorithm the C `_decimal` module mirrors):
 *
 *   shift = len(b_int) - len(a_int) + prec + 1
 *   exp   = a.exp - b.exp - shift
 *   coeff, remainder = divmod(a_int * 10^shift, b_int)   (symmetric if shift < 0)
 *
 *   - inexact (remainder != 0): if coeff % 5 == 0 then coeff += 1 (guard-digit
 *     fix so half-even rounding at prec lands on the right value);
 *   - exact: walk the exponent up toward the ideal (a.exp - b.exp) while the
 *     coefficient stays divisible by 10 — this is what makes "1E+5"/"100"
 *     render as "1E+3" instead of "1000".
 *
 * The result is then `_fix`ed to the 28-digit context.
 */
export function pyDiv(a: PyDecimal, b: PyDecimal): PyDecimal {
  if (b.v.isZero()) {
    throw new Error("Division by zero");
  }
  const neg = a.v.isNeg() !== b.v.isNeg();
  if (a.v.isZero()) {
    // CPython: 0 / x → (0, a.exp - b.exp), sign kept.
    return fixResult(0n, a.exp - b.exp, neg);
  }
  const aDigits = coeffDigits(a.v, a.exp);
  const bDigits = coeffDigits(b.v, b.exp);
  const shift = bDigits.length - aDigits.length + CONTEXT_PRECISION + 1;
  const exp = a.exp - b.exp - shift;
  let op1 = BigInt(aDigits);
  let op2 = BigInt(bDigits);
  if (shift >= 0) {
    op1 *= 10n ** BigInt(shift);
  } else {
    op2 *= 10n ** BigInt(-shift);
  }
  const q = op1 / op2;
  const r = op1 % op2;
  if (r !== 0n) {
    const coeff = q % 5n === 0n ? q + 1n : q;
    return fixResult(coeff, exp, neg);
  }
  // Exact quotient: get as close to the ideal exponent as possible.
  const idealExp = a.exp - b.exp;
  let coeff = q;
  let outExp = exp;
  while (outExp < idealExp && coeff % 10n === 0n) {
    coeff /= 10n;
    outExp += 1;
  }
  return fixResult(coeff, outExp, neg);
}

/** Exact integer power (n ≥ 0), exponent = n * a.exp — matches Python `**`
 * for integral exponents whose exact result fits the 28-digit context. */
export function pyPowInt(a: PyDecimal, n: number): PyDecimal {
  return withInternalPrecision(() => make(a.v.pow(n), a.exp * n));
}

/** Python unary minus: value negated, scale preserved. Zero negates to
 * positive zero (`str(-Decimal(0)) == '0'`, `str(-Decimal('-0.00000000')) == '0E-8'`). */
export function pyNeg(a: PyDecimal): PyDecimal {
  return a.v.isZero() ? { v: a.v.abs(), exp: a.exp } : { v: a.v.neg(), exp: a.exp };
}

/** Python `abs()`: scale preserved. */
export function pyAbs(a: PyDecimal): PyDecimal {
  return { v: a.v.abs(), exp: a.exp };
}

// --- Plain decimal.js wrappers (Python default context: precision 28) ---

/** Numeric comparison mirroring Python `a < b` / `a > b` on Decimals (-1/0/1). */
export function pyCmp(a: PyDecimal, b: PyDecimal): number {
  const c = a.v.comparedTo(b.v);
  return c < 0 ? -1 : c > 0 ? 1 : 0;
}

export const add = (a: Decimal | string | number, b: Decimal | string | number): Decimal =>
  new Decimal(a).plus(b);

export const mul = (a: Decimal | string | number, b: Decimal | string | number): Decimal =>
  new Decimal(a).times(b);

export const div = (a: Decimal | string | number, b: Decimal | string | number): Decimal =>
  new Decimal(a).dividedBy(b);