/**
 * Python-parity tests for ledger.ts.
 *
 * The arithmetic scenarios below were verified step-by-step against Python
 * `decimal.Decimal` (backend/.venv): e.g. (1000.00 + 1100.00) / 200 → "10.50",
 * avg × 150 → "1575.00", 1725.00 − 1575.00 → "150.00" — exactly the values
 * asserted here.
 */
import { describe, it, expect } from "vitest";
import type { OperationRecord } from "../../db/records";
import {
  replay,
  replaySeries,
  lotAverage,
  remainingCost,
  compareOperations,
  moneyStr,
} from "../ledger";
import { pyStr } from "../decimal";

let nextId = 0;
function op(partial: Partial<OperationRecord> & Pick<OperationRecord, "op_date" | "type">): OperationRecord {
  nextId += 1;
  return {
    id: `op-${nextId}`,
    account_id: "acc-1",
    op_time: null,
    seq: 0,
    instrument_id: null,
    quantity: null,
    price: null,
    amount: "0",
    currency: "RUB",
    dividend_gross: null,
    tax: null,
    comment: null,
    source: "manual",
    source_hash: null,
    import_batch_id: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
    ...partial,
  };
}

const tickerOf = (o: OperationRecord): string | null => o.instrument_id;

describe("replay — average-cost position math", () => {
  it("buy, buy, sell with average cost", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", price: "10.00", amount: "1000.00" }),
        op({ id: "b2", op_date: "2024-02-10", type: "buy", instrument_id: "SBER", quantity: "100", price: "11.00", amount: "1100.00" }),
        op({ id: "s1", op_date: "2024-03-10", type: "sell", instrument_id: "SBER", quantity: "150", price: "11.50", amount: "1725.00" }),
      ],
      tickerOf,
    );

    // avg = 2100.00 / 200 = "10.50"; cost_out = 1575.00; realized = 150.00
    expect(moneyStr(state.realized)).toBe("150.00");
    expect(moneyStr(state.cash)).toBe("-375.00"); // -1000.00 - 1100.00 + 1725.00
    expect(moneyStr(state.realized_by_ticker.get("SBER")!)).toBe("150.00");

    const lot = state.positions.get("SBER")!;
    expect(pyStr(lot.quantity)).toBe("50");
    expect(pyStr(lot.cost)).toBe("525.00");
    expect(moneyStr(lotAverage(lot))).toBe("10.50"); // 525.00 / 50
    expect(moneyStr(remainingCost(state))).toBe("525.00");

    expect(state.realized_trades).toHaveLength(1);
    const trade = state.realized_trades[0];
    expect(trade.op_date).toBe("2024-03-10");
    expect(trade.ticker).toBe("SBER");
    expect(pyStr(trade.quantity)).toBe("150");
    expect(pyStr(trade.price)).toBe("11.50");
    expect(pyStr(trade.amount)).toBe("1725.00");
    expect(pyStr(trade.avg_cost)).toBe("10.50");
    expect(pyStr(trade.realized)).toBe("150.00");
  });

  it("sell price falls back to amount/qty when price is falsy", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", price: "10.00", amount: "1000.00" }),
        op({ id: "s1", op_date: "2024-02-10", type: "sell", instrument_id: "SBER", quantity: "100", price: null, amount: "1150" }),
      ],
      tickerOf,
    );
    // Python: price if price else (amount / qty if qty else ZERO) → 1150 / 100 = "11.5"
    expect(pyStr(state.realized_trades[0].price)).toBe("11.5");
  });

  it("sell without qty or price records ZERO price", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", amount: "1000.00" }),
        op({ id: "s1", op_date: "2024-02-10", type: "sell", instrument_id: "SBER", amount: "1725.00" }),
      ],
      tickerOf,
    );
    expect(pyStr(state.realized_trades[0].price)).toBe("0");
    expect(pyStr(state.realized_trades[0].avg_cost)).toBe("10.00"); // avg × 0 qty → cost_out 0
    expect(pyStr(state.realized)).toBe("1725.00");
  });

  it("epsilon cleanup zeroes a nearly-sold lot", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", amount: "1000.00" }),
        op({ id: "s1", op_date: "2024-02-10", type: "sell", instrument_id: "SBER", quantity: "100.000000005", amount: "1000.00000005" }),
      ],
      tickerOf,
    );
    const lot = state.positions.get("SBER")!;
    expect(pyStr(lot.quantity)).toBe("0");
    expect(pyStr(lot.cost)).toBe("0");
  });

  it("buy/sell without an instrument are skipped", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", quantity: "100", amount: "1000.00" }),
        op({ id: "s1", op_date: "2024-02-10", type: "sell", quantity: "100", amount: "1100.00" }),
      ],
      tickerOf,
    );
    expect(state.positions.size).toBe(0);
    expect(pyStr(state.cash)).toBe("0");
    expect(state.realized_trades).toHaveLength(0);
  });

  it("deposit_flows use XIRR sign convention", () => {
    const state = replay(
      [
        op({ id: "d1", op_date: "2024-01-05", type: "deposit", amount: "5000" }),
        op({ id: "w1", op_date: "2024-06-05", type: "withdrawal", amount: "1000" }),
      ],
      tickerOf,
    );
    expect(pyStr(state.deposits)).toBe("5000");
    expect(pyStr(state.withdrawals)).toBe("1000");
    expect(pyStr(state.cash)).toBe("4000");
    expect(state.deposit_flows.map((f) => f.date)).toEqual(["2024-01-05", "2024-06-05"]);
    expect(pyStr(state.deposit_flows[0].amount)).toBe("-5000");
    expect(pyStr(state.deposit_flows[1].amount)).toBe("1000");
  });
});

describe("replay — dividends and taxes", () => {
  it("dividend net goes to cash and dividends_by_ticker; tax accumulates", () => {
    const state = replay(
      [
        op({ id: "div1", op_date: "2024-05-10", type: "dividend", instrument_id: "SBER", amount: "521.00", tax: "78.00" }),
      ],
      tickerOf,
    );
    expect(pyStr(state.cash)).toBe("521.00");
    expect(pyStr(state.dividends)).toBe("521.00");
    expect(pyStr(state.dividend_tax)).toBe("78.00");
    expect(pyStr(state.dividends_by_ticker.get("SBER")!)).toBe("521.00");
  });

  it("zero-valued tax strings are falsy like Python Decimal('0.00')", () => {
    const state = replay(
      [
        op({ id: "div1", op_date: "2024-05-10", type: "dividend", instrument_id: "SBER", amount: "600.00", tax: "0.00" }),
        op({ id: "div2", op_date: "2024-06-10", type: "dividend", instrument_id: "SBER", amount: "600.00", tax: null }),
      ],
      tickerOf,
    );
    expect(pyStr(state.dividend_tax)).toBe("0");
  });

  it("dividend without ticker still hits cash, not dividends_by_ticker", () => {
    const state = replay(
      [op({ id: "div1", op_date: "2024-05-10", type: "dividend", amount: "521.00" })],
      tickerOf,
    );
    expect(pyStr(state.cash)).toBe("521.00");
    expect(state.dividends_by_ticker.size).toBe(0);
  });

  it("fee and tax types reduce cash", () => {
    const state = replay(
      [
        op({ id: "d1", op_date: "2024-01-05", type: "deposit", amount: "10000" }),
        op({ id: "f1", op_date: "2024-02-05", type: "fee", amount: "30.00" }),
        op({ id: "t1", op_date: "2024-03-05", type: "tax", amount: "100.00" }),
      ],
      tickerOf,
    );
    expect(pyStr(state.cash)).toBe("9870.00");
    expect(pyStr(state.fees)).toBe("30.00");
    expect(pyStr(state.taxes)).toBe("100.00");
  });
});

describe("replay — asOf cutoff and ordering", () => {
  it("operations after asOf are skipped (string compare)", () => {
    const state = replay(
      [
        op({ id: "d1", op_date: "2024-06-15", type: "deposit", amount: "1000" }),
        op({ id: "d2", op_date: "2024-06-16", type: "deposit", amount: "2000" }),
      ],
      tickerOf,
      "2024-06-15",
    );
    expect(pyStr(state.cash)).toBe("1000");
    expect(state.deposit_flows).toHaveLength(1);
  });

  it("empty op_time sorts before any time (Python time.min)", () => {
    const a = op({ id: "x", op_date: "2024-01-01", op_time: null, seq: 0, type: "deposit", amount: "1" });
    const b = op({ id: "y", op_date: "2024-01-01", op_time: "01:00:00", seq: 0, type: "deposit", amount: "2" });
    expect(compareOperations(a, b)).toBe(-1);
    expect(compareOperations(b, a)).toBe(1);
  });

  it("seq breaks same-day same-time ties", () => {
    const a = op({ id: "x", op_date: "2024-01-01", op_time: "10:00:00", seq: 1, type: "deposit" });
    const b = op({ id: "y", op_date: "2024-01-01", op_time: "10:00:00", seq: 2, type: "deposit" });
    expect(compareOperations(a, b)).toBe(-1);
  });
});

describe("replay — corporate actions (split/spinoff/merge, frontend-only)", () => {
  it("split credits quantity at zero cost: cash and realized untouched", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", price: "10.00", amount: "1000.00" }),
        op({ id: "sp1", op_date: "2024-02-10", type: "split", instrument_id: "SBER", quantity: "100", amount: "0" }),
      ],
      tickerOf,
    );
    const lot = state.positions.get("SBER")!;
    expect(pyStr(lot.quantity)).toBe("200");
    expect(pyStr(lot.cost)).toBe("1000.00"); // zero-cost credit
    expect(moneyStr(lotAverage(lot))).toBe("5.00"); // 1000.00 / 200
    expect(pyStr(state.cash)).toBe("-1000.00");
    expect(pyStr(state.realized)).toBe("0");
    expect(state.realized_trades).toHaveLength(0);
  });

  it("spinoff credits quantity like a split", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "GAZP", quantity: "50", amount: "5000.00" }),
        op({ id: "so1", op_date: "2024-03-01", type: "spinoff", instrument_id: "GAZP", quantity: "10", amount: "0" }),
      ],
      tickerOf,
    );
    const lot = state.positions.get("GAZP")!;
    expect(pyStr(lot.quantity)).toBe("60");
    expect(pyStr(lot.cost)).toBe("5000.00");
    expect(pyStr(state.cash)).toBe("-5000.00");
  });

  it("merge with negative quantity debits the lot (consolidation)", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "AFKS", quantity: "1000", price: "10.00", amount: "10000.00" }),
        op({ id: "mg1", op_date: "2024-05-01", type: "merge", instrument_id: "AFKS", quantity: "-900", amount: "0" }),
      ],
      tickerOf,
    );
    const lot = state.positions.get("AFKS")!;
    expect(pyStr(lot.quantity)).toBe("100");
    expect(pyStr(lot.cost)).toBe("10000.00"); // cost unchanged, avg rises to 100.00
    expect(moneyStr(lotAverage(lot))).toBe("100.00");
    expect(pyStr(state.cash)).toBe("-10000.00");
  });

  it("corp actions without an instrument or with zero quantity are skipped", () => {
    const state = replay(
      [
        op({ id: "sp1", op_date: "2024-01-10", type: "split", quantity: "100", amount: "0" }),
        op({ id: "sp2", op_date: "2024-01-11", type: "split", instrument_id: "SBER", amount: "0" }),
        op({ id: "sp3", op_date: "2024-01-12", type: "split", instrument_id: "SBER", quantity: "0", amount: "0" }),
      ],
      tickerOf,
    );
    expect(state.positions.size).toBe(0);
    expect(pyStr(state.cash)).toBe("0");
  });

  it("corp action on an empty book opens a lot at zero cost", () => {
    const state = replay(
      [op({ id: "so1", op_date: "2024-03-01", type: "spinoff", instrument_id: "NEW", quantity: "5", amount: "0" })],
      tickerOf,
    );
    const lot = state.positions.get("NEW")!;
    expect(pyStr(lot.quantity)).toBe("5");
    expect(pyStr(lot.cost)).toBe("0");
  });

  it("negative merge that over-debits clamps the lot to zero (no negative position)", () => {
    const state = replay(
      [
        op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "100", price: "10.00", amount: "1000.00" }),
        op({ id: "s1", op_date: "2024-02-01", type: "sell", instrument_id: "SBER", quantity: "100", price: "12.00", amount: "1200.00" }),
        op({ id: "mg1", op_date: "2024-03-01", type: "merge", instrument_id: "SBER", quantity: "-100", amount: "0" }),
      ],
      tickerOf,
    );
    const lot = state.positions.get("SBER")!;
    expect(pyStr(lot.quantity)).toBe("0"); // clamped, not -100
    expect(pyStr(lot.cost)).toBe("0"); // no orphaned cost inflating remaining_cost
    expect(pyStr(state.cash)).toBe("200.00"); // corp action leaves cash untouched
  });
});

describe("replaySeries", () => {
  it("matches replay() at every date and deep-copies snapshots", () => {
    const ops = [
      op({ id: "d1", op_date: "2024-01-01", type: "deposit", amount: "1000.00" }),
      op({ id: "b1", op_date: "2024-01-10", type: "buy", instrument_id: "SBER", quantity: "10", amount: "500.00" }),
      op({ id: "b2", op_date: "2024-02-10", type: "buy", instrument_id: "GAZP", quantity: "5", amount: "250.00" }),
      op({ id: "s1", op_date: "2024-03-10", type: "sell", instrument_id: "SBER", quantity: "4", amount: "240.00" }),
      op({ id: "dv1", op_date: "2024-04-10", type: "dividend", instrument_id: "GAZP", amount: "30.00" }),
      op({ id: "w1", op_date: "2024-05-10", type: "withdrawal", amount: "100.00" }),
    ];
    const dates = ["2024-01-01", "2024-01-10", "2024-02-10", "2024-02-20", "2024-03-10", "2024-04-10", "2024-05-10"];
    const series = replaySeries(ops, tickerOf, dates);
    for (const date of dates) {
      const expected = replay(ops, tickerOf, date);
      const snap = series.get(date)!;
      expect(pyStr(snap.cash)).toBe(pyStr(expected.cash));
      expect([...snap.positions.keys()]).toEqual([...expected.positions.keys()]);
      for (const [ticker, lot] of expected.positions) {
        const got = snap.positions.get(ticker)!;
        expect(pyStr(got.quantity)).toBe(pyStr(lot.quantity));
        expect(pyStr(got.cost)).toBe(pyStr(lot.cost));
      }
    }
    // Deep copy: later buys/sells must not mutate earlier snapshots.
    expect(pyStr(series.get("2024-01-10")!.positions.get("SBER")!.quantity)).toBe("10");
    expect(series.get("2024-01-10")!.positions.has("GAZP")).toBe(false);
    expect(pyStr(series.get("2024-03-10")!.positions.get("SBER")!.quantity)).toBe("6");
    // Unsorted / duplicate dates are normalized to ascending unique keys.
    const reversed = replaySeries(ops, tickerOf, ["2024-03-10", "2024-01-10", "2024-03-10"]);
    expect([...reversed.keys()]).toEqual(["2024-01-10", "2024-03-10"]);
  });
});

describe("moneyStr serialization", () => {
  it("round-trips scale-preserving strings", () => {
    const state = replay(
      [op({ id: "d1", op_date: "2024-01-05", type: "deposit", amount: "1000.00" })],
      tickerOf,
    );
    expect(moneyStr(state.deposits)).toBe("1000.00");
    expect(pyStr(state.deposits)).toBe("1000.00");
  });
});