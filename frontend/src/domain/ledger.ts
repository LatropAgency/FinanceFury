/**
 * Port of backend/app/services/ledger.py — average-cost position replay.
 *
 * Operates on OperationRecord[] (money fields are decimal STRINGS end-to-end).
 * All arithmetic uses the Python-parity PyDecimal helpers from ./decimal so
 * results serialize exactly like Python `str(Decimal)`; LedgerState exposes
 * money as PyDecimal (serialize with pyStr/moneyStr to keep the string
 * contract at module boundaries).
 */
import type { OperationRecord } from "../db/records";
import {
  type PyDecimal,
  pyAdd,
  pyCmp,
  pyDiv,
  pyMul,
  pyNeg,
  pySub,
  pyStr,
  pyDecimal,
  pyTruthy,
} from "./decimal";

const ZERO: PyDecimal = pyDecimal("0");
/** Sell cleanup epsilon, mirroring Python `Decimal("0.00000001")`. */
const QTY_EPS = pyDecimal("0.00000001");

export interface LotState {
  quantity: PyDecimal;
  cost: PyDecimal;
}

export interface RealizedTrade {
  op_date: string;
  ticker: string;
  quantity: PyDecimal;
  price: PyDecimal;
  amount: PyDecimal;
  avg_cost: PyDecimal;
  realized: PyDecimal;
}

export interface LedgerState {
  cash: PyDecimal;
  deposits: PyDecimal;
  withdrawals: PyDecimal;
  dividends: PyDecimal;
  fees: PyDecimal;
  taxes: PyDecimal;
  dividend_tax: PyDecimal;
  realized: PyDecimal;
  positions: Map<string, LotState>;
  dividends_by_ticker: Map<string, PyDecimal>;
  realized_by_ticker: Map<string, PyDecimal>;
  realized_trades: RealizedTrade[];
  /** (op_date, flow) — deposits negative, withdrawals positive (XIRR sign convention). */
  deposit_flows: Array<{ date: string; amount: PyDecimal }>;
}

/** Average cost of a lot; zero when the lot is empty (Python `average` property). */
export function lotAverage(lot: LotState): PyDecimal {
  if (lot.quantity.v.isZero()) {
    return ZERO;
  }
  return pyDiv(lot.cost, lot.quantity);
}

/** Total remaining cost across positions (Python `remaining_cost` property). */
export function remainingCost(state: LedgerState): PyDecimal {
  let total = ZERO;
  for (const lot of state.positions.values()) {
    total = pyAdd(total, lot.cost);
  }
    return total;
}

/** Python: (op_date, op_time or time.min, seq, id) — lexicographic tuple.
 *  `||` mirrors Python falsiness (empty-string op_time also falls back). */
export function operationSortKey(op: OperationRecord): [string, string, number, string] {
  return [op.op_date, op.op_time || "00:00:00", op.seq, op.id];
}

export function compareOperations(a: OperationRecord, b: OperationRecord): number {
  const ka = operationSortKey(a);
  const kb = operationSortKey(b);
  if (ka[0] !== kb[0]) {
    return ka[0] < kb[0] ? -1 : 1;
  }
  if (ka[1] !== kb[1]) {
    return ka[1] < kb[1] ? -1 : 1;
  }
  if (ka[2] !== kb[2]) {
    return ka[2] - kb[2];
  }
  return ka[3] < kb[3] ? -1 : ka[3] > kb[3] ? 1 : 0;
}

function parseOpDecimal(raw: string | null | undefined): PyDecimal {
  // Python `Decimal(op.amount or ZERO)` — null/empty amount means 0.
  if (raw === null || raw === undefined || raw === "") {
    return ZERO;
  }
  return pyDecimal(raw);
}

function emptyState(): LedgerState {
  return {
    cash: ZERO,
    deposits: ZERO,
    withdrawals: ZERO,
    dividends: ZERO,
    fees: ZERO,
    taxes: ZERO,
    dividend_tax: ZERO,
    realized: ZERO,
    positions: new Map(),
    dividends_by_ticker: new Map(),
    realized_by_ticker: new Map(),
    realized_trades: [],
    deposit_flows: [],
  };
}

function applyOperation(
  state: LedgerState,
  op: OperationRecord,
  tickerOf: (op: OperationRecord) => string | null,
): void {
  const amount = parseOpDecimal(op.amount);
  const qty = parseOpDecimal(op.quantity);
  const price = parseOpDecimal(op.price);
  const ticker = tickerOf(op);

  if (op.type === "buy") {
    if (ticker === null) {
      return;
    }
    let lot = state.positions.get(ticker);
    if (!lot) {
      lot = { quantity: ZERO, cost: ZERO };
      state.positions.set(ticker, lot);
    }
    lot.quantity = pyAdd(lot.quantity, qty);
    lot.cost = pyAdd(lot.cost, amount);
    state.cash = pySub(state.cash, amount);
  } else if (op.type === "sell") {
    if (ticker === null) {
      return;
    }
    let lot = state.positions.get(ticker);
    if (!lot) {
      lot = { quantity: ZERO, cost: ZERO };
      state.positions.set(ticker, lot);
    }
    const avg = lotAverage(lot);
    const costOut = pyMul(avg, qty);
    const realized = pySub(amount, costOut);
    lot.quantity = pySub(lot.quantity, qty);
    lot.cost = pySub(lot.cost, costOut);
    if (lot.quantity.v.abs().lessThan(QTY_EPS.v)) {
      lot.quantity = ZERO;
      lot.cost = ZERO;
    }
    state.cash = pyAdd(state.cash, amount);
    state.realized = pyAdd(state.realized, realized);
    state.realized_by_ticker.set(
      ticker,
      pyAdd(state.realized_by_ticker.get(ticker) ?? ZERO, realized),
    );
    state.realized_trades.push({
      op_date: op.op_date,
      ticker,
      quantity: qty,
      // Python: price if price else (amount / qty if qty else ZERO) — Decimal 0 is falsy.
      price: pyTruthy(price) ? price : pyTruthy(qty) ? pyDiv(amount, qty) : ZERO,
      amount,
      avg_cost: avg,
      realized,
    });
  } else if (op.type === "deposit") {
    state.cash = pyAdd(state.cash, amount);
    state.deposits = pyAdd(state.deposits, amount);
    state.deposit_flows.push({ date: op.op_date, amount: pyNeg(amount) });
  } else if (op.type === "withdrawal") {
    state.cash = pySub(state.cash, amount);
    state.withdrawals = pyAdd(state.withdrawals, amount);
    state.deposit_flows.push({ date: op.op_date, amount });
  } else if (op.type === "dividend") {
    const net = amount;
    state.cash = pyAdd(state.cash, net);
    state.dividends = pyAdd(state.dividends, net);
    const withheld = op.tax ? parseOpDecimal(op.tax) : ZERO;
    if (pyTruthy(withheld)) {
      state.dividend_tax = pyAdd(state.dividend_tax, withheld);
    }
    // Python `if ticker:` — falsy (null OR empty-string) tickers are skipped.
    if (ticker) {
      state.dividends_by_ticker.set(
        ticker,
        pyAdd(state.dividends_by_ticker.get(ticker) ?? ZERO, net),
      );
    }
  } else if (op.type === "fee") {
    state.cash = pySub(state.cash, amount);
    state.fees = pyAdd(state.fees, amount);
  } else if (op.type === "tax") {
    state.cash = pySub(state.cash, amount);
    state.taxes = pyAdd(state.taxes, amount);
  } else if (op.type === "split" || op.type === "spinoff" || op.type === "merge") {
    // Corporate actions (frontend-only): shares are credited/debited at zero
    // cost — cash is untouched, average price moves. Skip rows without an
    // instrument or without a quantity (amount may be any value, incl. 0).
    if (ticker === null || !pyTruthy(qty)) {
      return;
    }
    let lot = state.positions.get(ticker);
    if (!lot) {
      lot = { quantity: ZERO, cost: ZERO };
      state.positions.set(ticker, lot);
    }
    lot.quantity = pyAdd(lot.quantity, qty);
    // Mirror the sell branch's cleanup: drop orphaned cost once the lot is
    // (near-)empty, and clamp a negative merge on an empty/fully-sold book —
    // corp-action lots carry no cost, so zeroing loses nothing.
    if (lot.quantity.v.abs().lessThan(QTY_EPS.v) || pyCmp(lot.quantity, ZERO) < 0) {
      lot.quantity = ZERO;
      lot.cost = ZERO;
    }
  }
}

/**
 * Replay operations into a ledger state (average-cost method).
 *
 * `tickerOf` resolves an operation's position key: Python keys positions by
 * instrument ticker and skips buy/sell/dividend-without-instrument rows;
 * the frontend record carries instrument_id, so the caller injects the
 * resolution (return null → skip, like Python's `instrument is None`).
 */
export function replay(
  operations: OperationRecord[],
  tickerOf: (op: OperationRecord) => string | null,
  asOf?: string,
): LedgerState {
  const state = emptyState();
  const ordered = [...operations].sort(compareOperations);
  for (const op of ordered) {
    if (asOf !== undefined && op.op_date > asOf) {
      continue;
    }
    applyOperation(state, op, tickerOf);
  }
  return state;
}

export interface LedgerSnapshot {
  cash: PyDecimal;
  positions: Map<string, LotState>;
}

/**
 * Single-pass variant of `replay` for many dates: sorts and walks the
 * operations once, snapshotting `cash` and deep-copied `positions` at each
 * requested date. Equivalent to `replay(ops, tickerOf, date)` per date (same
 * sort order and state transitions), without re-sorting/re-walking the prefix.
 */
export function replaySeries(
  operations: readonly OperationRecord[],
  tickerOf: (op: OperationRecord) => string | null,
  dates: readonly string[],
): Map<string, LedgerSnapshot> {
  const ordered = [...operations].sort(compareOperations);
  const wanted = [...new Set(dates)].sort();
  const state = emptyState();
  const snapshots = new Map<string, LedgerSnapshot>();
  let i = 0;
  for (const date of wanted) {
    while (i < ordered.length && ordered[i]!.op_date <= date) {
      applyOperation(state, ordered[i]!, tickerOf);
      i += 1;
    }
    // Lots are mutated in place by applyOperation → copy before snapshotting.
    const positions = new Map<string, LotState>();
    for (const [ticker, lot] of state.positions) {
      positions.set(ticker, { quantity: lot.quantity, cost: lot.cost });
    }
    snapshots.set(date, { cash: state.cash, positions });
  }
  return snapshots;
}

/** Serialize a PyDecimal to the money-as-string contract. */
export function moneyStr(d: PyDecimal): string {
  return pyStr(d);
}