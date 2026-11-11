from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, time
from decimal import Decimal

from app.models.entities import Operation, OperationType

ZERO = Decimal("0")


@dataclass
class LotState:
    quantity: Decimal = ZERO
    cost: Decimal = ZERO

    @property
    def average(self) -> Decimal:
        if self.quantity == 0:
            return ZERO
        return self.cost / self.quantity


@dataclass
class RealizedTrade:
    op_date: date
    ticker: str
    quantity: Decimal
    price: Decimal
    amount: Decimal
    avg_cost: Decimal
    realized: Decimal


@dataclass
class LedgerState:
    cash: Decimal = ZERO
    deposits: Decimal = ZERO
    withdrawals: Decimal = ZERO
    dividends: Decimal = ZERO
    fees: Decimal = ZERO
    taxes: Decimal = ZERO
    dividend_tax: Decimal = ZERO
    realized: Decimal = ZERO
    positions: dict[str, LotState] = field(default_factory=dict)
    dividends_by_ticker: dict[str, Decimal] = field(default_factory=dict)
    realized_by_ticker: dict[str, Decimal] = field(default_factory=dict)
    realized_trades: list[RealizedTrade] = field(default_factory=list)
    deposit_flows: list[tuple[date, Decimal]] = field(default_factory=list)

    @property
    def remaining_cost(self) -> Decimal:
        return sum((lot.cost for lot in self.positions.values()), ZERO)


def _ticker_key(op: Operation) -> str | None:
    if op.instrument is None:
        return None
    return op.instrument.ticker


def operation_sort_key(op: Operation) -> tuple[date, time, int, str]:
    return (op.op_date, op.op_time or time.min, op.seq, op.id)


def replay(operations: list[Operation], as_of: date | None = None) -> LedgerState:
    state = LedgerState()
    ordered = sorted(operations, key=operation_sort_key)
    for op in ordered:
        if as_of is not None and op.op_date > as_of:
            continue
        amount = Decimal(op.amount or ZERO)
        qty = Decimal(op.quantity or ZERO)
        price = Decimal(op.price or ZERO)
        ticker = _ticker_key(op)

        if op.type == OperationType.buy:
            if ticker is None:
                continue
            lot = state.positions.setdefault(ticker, LotState())
            lot.quantity += qty
            lot.cost += amount
            state.cash -= amount
        elif op.type == OperationType.sell:
            if ticker is None:
                continue
            lot = state.positions.setdefault(ticker, LotState())
            avg = lot.average
            cost_out = avg * qty
            realized = amount - cost_out
            lot.quantity -= qty
            lot.cost -= cost_out
            if abs(lot.quantity) < Decimal("0.00000001"):
                lot.quantity = ZERO
                lot.cost = ZERO
            state.cash += amount
            state.realized += realized
            state.realized_by_ticker[ticker] = state.realized_by_ticker.get(ticker, ZERO) + realized
            state.realized_trades.append(
                RealizedTrade(
                    op_date=op.op_date,
                    ticker=ticker,
                    quantity=qty,
                    price=price if price else (amount / qty if qty else ZERO),
                    amount=amount,
                    avg_cost=avg,
                    realized=realized,
                )
            )
        elif op.type == OperationType.deposit:
            state.cash += amount
            state.deposits += amount
            state.deposit_flows.append((op.op_date, -amount))
        elif op.type == OperationType.withdrawal:
            state.cash -= amount
            state.withdrawals += amount
            state.deposit_flows.append((op.op_date, amount))
        elif op.type == OperationType.dividend:
            net = amount
            state.cash += net
            state.dividends += net
            withheld = getattr(op, "tax", None) or ZERO
            if withheld:
                state.dividend_tax += withheld
            if ticker:
                state.dividends_by_ticker[ticker] = state.dividends_by_ticker.get(ticker, ZERO) + net
        elif op.type == OperationType.fee:
            state.cash -= amount
            state.fees += amount
        elif op.type == OperationType.tax:
            state.cash -= amount
            state.taxes += amount
    return state
