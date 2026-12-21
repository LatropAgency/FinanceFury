/** Strict decimal gate for free-text money inputs — rejects "1,5", "abc",
 * hex, and decimal.js's NaN/Infinity acceptance. Stored money must be a
 * Python-style decimal string; anything else would throw during replay/
 * valuation reads (domain `pyDecimal`). Shares the core grammar so the gate
 * and the parser can never drift apart. */
import { STRICT_DEC } from "@core/domain/decimal";

export function isValidDecimal(raw: string): boolean {
  return STRICT_DEC.test(raw.trim());
}