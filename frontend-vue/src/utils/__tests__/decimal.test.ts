import { describe, expect, it } from "vitest";
import { isValidDecimal } from "@/utils/decimal";

describe("isValidDecimal", () => {
  it("accepts Python-style decimal strings", () => {
    expect(isValidDecimal("0")).toBe(true);
    expect(isValidDecimal("1.5")).toBe(true);
    expect(isValidDecimal("-1000.00")).toBe(true);
    expect(isValidDecimal("1E+5")).toBe(true);
    expect(isValidDecimal(".5")).toBe(true);
    expect(isValidDecimal("  42  ")).toBe(true);
  });

  it("rejects free-text junk that would poison replay/valuation reads", () => {
    expect(isValidDecimal("")).toBe(false);
    expect(isValidDecimal("1,5")).toBe(false); // ru locale comma
    expect(isValidDecimal("1 000")).toBe(false);
    expect(isValidDecimal("abc")).toBe(false);
    expect(isValidDecimal("0x10")).toBe(false); // decimal.js hex acceptance
    expect(isValidDecimal("Infinity")).toBe(false);
    expect(isValidDecimal("1.2.3")).toBe(false);
    expect(isValidDecimal("+")).toBe(false);
  });
});