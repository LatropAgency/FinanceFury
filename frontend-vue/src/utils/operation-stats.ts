/**
 * Ledger summary aggregation (legacy parity with the React «Live Summary
 * Bar»): row count + net cashflow where deposits/dividends are inflows and
 * every other type is an outflow. Unlike legacy's naive cross-currency
 * `Number` add, each row is converted to the display currency through core
 * `convertAmount` (rate as of the op date, latest-known fallback); a currency
 * with no rate at all contributes 0 — core convert_amount semantics.
 */
import { parseDec, pyAdd, pyDecimal, pySub, pyCmp, pyStr } from "@core/domain/decimal";
import { convertAmount } from "@core/domain/fx";
import type { FxRateRecord, OperationRecord } from "@core/db/records";

/** Only the fields the aggregation reads — keeps tests fixture-light. */
export type StatOperation = Pick<OperationRecord, "type" | "amount" | "currency" | "op_date">;

export interface OperationStats {
  count: number;
  /** Net cashflow as a decimal string in the display currency. */
  net: string;
  negative: boolean;
}

const INFLOWS = new Set(["deposit", "dividend"]);

const ZERO = () => pyDecimal("0");

export function summarizeOperations(
  ops: readonly StatOperation[],
  rates: readonly FxRateRecord[],
  displayCurrency: string,
): OperationStats {
  let net = ZERO();
  for (const op of ops) {
    const amount = parseDec(op.amount) ?? ZERO();
    const converted = convertAmount(rates, amount, op.currency, displayCurrency, op.op_date);
    net = INFLOWS.has(op.type) ? pyAdd(net, converted) : pySub(net, converted);
  }
  return { count: ops.length, net: pyStr(net), negative: pyCmp(net, ZERO()) < 0 };
}