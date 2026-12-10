import { describe, it, expect } from "vitest";
import { parseDec, pyStr, pyAdd, pyMul, pyDiv } from "../decimal";

const parseCases: Array<[string, string]> = [
  ["1E+5", "1E+5"],
  ["1.5E+3", "1.5E+3"],
  ["1E-3", "0.001"],
  ["1.50E+2", "150"],
  ["0E+5", "0E+5"],
  ["-1E+5", "-1E+5"],
  ["1E+7", "1E+7"],
  ["1.2345E-7", "1.2345E-7"],
  ["-1.5E-2", "-0.015"],
  ["1000.00", "1000.00"],
  ["0.00", "0.00"],
  ["-0", "-0"],
  ["0.0000001", "1E-7"],
  ["-0.0000001", "-1E-7"],
];

/** Ground truth from backend/.venv/bin/python (default context: prec 28, HALF_EVEN). */
const divCases: Array<[string, string, string]> = [
  ["1E+5", "100", "1E+3"],
  ["2100.00", "200", "10.50"],
  ["100", "0.01", "1.00E+4"],
  ["1000", "3", "333.3333333333333333333333333"],
  ["1", "3", "0.3333333333333333333333333333"],
  ["0.00", "200", "0.00"],
  ["-1000.00", "8", "-125.00"],
  ["1234.56", "7", "176.3657142857142857142857143"],
  ["0.1", "0.3", "0.3333333333333333333333333333"],
  ["1", "7", "0.1428571428571428571428571429"],
  ["1E+30", "3", "3.333333333333333333333333333E+29"],
  ["1E+10", "3", "3333333333.333333333333333333"],
  ["1e39", "3", "3.333333333333333333333333333E+38"],
  ["1", "1E+5", "0.00001"],
  ["1E-30", "3", "3.333333333333333333333333333E-31"],
  ["0.000001", "3", "3.333333333333333333333333333E-7"],
  ["123456789012345678901234567890", "7", "1.763668414462081127160493827E+28"],
  ["-1E+5", "100", "-1E+3"],
  ["1.5E+2", "5", "3E+1"],
  ["2.50", "5", "0.50"],
  ["1E+2", "1E+2", "1"],
  ["0", "5", "0"],
  ["-0.00", "2", "-0.00"],
  ["5", "2", "2.5"],
  ["1", "2", "0.5"],
  ["1", "16", "0.0625"],
  ["7", "3", "2.333333333333333333333333333"],
  ["2", "3", "0.6666666666666666666666666667"],
];

describe("decimal: parse/format parity vs Python str(Decimal)", () => {
  it.each(parseCases)("pyStr(%s) === %s", (raw, expected) => {
    const d = parseDec(raw);
    expect(d).not.toBeNull();
    expect(pyStr(d!)).toBe(expected);
  });
});

describe("decimal: arithmetic parity vs Python default context", () => {
  it("mul/add basics", () => {
    expect(pyStr(pyMul(parseDec("1E+5")!, parseDec("2")!))).toBe("2E+5");
    expect(pyStr(pyAdd(parseDec("1E+5")!, parseDec("1")!))).toBe("100001");
    expect(
      pyStr(pyDiv(pyAdd(parseDec("1000.00")!, parseDec("1100.00")!), parseDec("200")!)),
    ).toBe("10.50");
  });

  it.each(divCases)("pyDiv(%s, %s) === %s", (a, b, expected) => {
    expect(pyStr(pyDiv(parseDec(a)!, parseDec(b)!))).toBe(expected);
  });
});
