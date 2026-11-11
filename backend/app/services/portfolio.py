from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy.orm import Session

from app.models.entities import Operation
from app.repositories import InstrumentRepository, OperationRepository, PriceRepository
from app.schemas.domain import (
    BrokerSummaryOut,
    HistoryPointOut,
    IncomeItemOut,
    PositionOut,
    RealizedTradeOut,
)
from app.services.ledger import ZERO, LedgerState, replay
from app.services.xirr import xirr


def _iter_days(date_from: date, date_to: date) -> list[date]:
    if date_to < date_from:
        return []
    days: list[date] = []
    cursor = date_from
    while cursor <= date_to:
        days.append(cursor)
        cursor += timedelta(days=1)
    return days


def resolve_history_dates(
    db: Session,
    account_id: str,
    *,
    date_from: date | None = None,
    date_to: date | None = None,
    dates: list[date] | None = None,
) -> list[date]:
    if dates:
        filtered = [d for d in dates if (date_from is None or d >= date_from) and (date_to is None or d <= date_to)]
        return sorted(set(filtered))

    op_dates = OperationRepository(db).list_distinct_dates(account_id)
    if not op_dates:
        return []

    start = date_from or min(op_dates)
    end = date_to or max(*op_dates, date.today())
    if end < start:
        return []
    return _iter_days(start, end)


def build_positions(db: Session, account_id: str, as_of: date) -> list[PositionOut]:
    ops = OperationRepository(db).list_for_account(account_id)
    state = replay(ops, as_of=as_of)
    instruments = InstrumentRepository(db).ticker_map()
    prices = PriceRepository(db)
    rows: list[PositionOut] = []
    mv_total = ZERO

    provisional: list[dict] = []
    for ticker, lot in state.positions.items():
        if lot.quantity == 0:
            continue
        inst = instruments.get(ticker)
        price_row = prices.get_as_of(inst.id, as_of) if inst else None
        price = Decimal(price_row.price) if price_row else None
        mv = (price * lot.quantity) if price is not None else None
        if mv is not None:
            mv_total += mv
        provisional.append(
            {
                "ticker": ticker,
                "name": (inst.short_name or inst.name) if inst else None,
                "short_name": inst.short_name if inst else None,
                "lat_name": inst.lat_name if inst else None,
                "type_name": inst.type_name if inst else None,
                "isin": inst.isin if inst else None,
                "sector": inst.sector if inst else None,
                "quantity": lot.quantity,
                "average_price": lot.average,
                "cost": lot.cost,
                "price": price,
                "price_date": price_row.date if price_row else None,
                "market_value": mv,
                "unrealized": (mv - lot.cost) if mv is not None else None,
                "realized": state.realized_by_ticker.get(ticker, ZERO),
                "dividends": state.dividends_by_ticker.get(ticker, ZERO),
                "missing_price": price is None,
            }
        )

    for item in provisional:
        weight = None
        if item["market_value"] is not None and mv_total != 0:
            weight = item["market_value"] / mv_total
        rows.append(
            PositionOut(
                ticker=item["ticker"],
                name=item["name"],
                short_name=item["short_name"],
                lat_name=item["lat_name"],
                type_name=item["type_name"],
                isin=item["isin"],
                sector=item["sector"],
                quantity=item["quantity"],
                average_price=item["average_price"],
                cost=item["cost"],
                price=item["price"],
                price_date=item["price_date"],
                market_value=item["market_value"],
                unrealized=item["unrealized"],
                weight=weight,
                realized=item["realized"],
                dividends=item["dividends"],
                missing_price=item["missing_price"],
            )
        )
    rows.sort(key=lambda r: r.market_value or ZERO, reverse=True)
    return rows


def build_summary(db: Session, account_id: str, as_of: date, currency: str = "RUB") -> BrokerSummaryOut:
    ops = OperationRepository(db).list_for_account(account_id)
    state = replay(ops, as_of=as_of)
    positions = build_positions(db, account_id, as_of)
    market_value = sum((p.market_value or ZERO for p in positions), ZERO)
    unrealized = sum((p.unrealized or ZERO for p in positions if p.unrealized is not None), ZERO)
    equity = market_value + state.cash
    fees_signed = -state.fees
    # Cash tax operations move cash. Dividend withholding is already inside the net dividend.
    cash_taxes_signed = -state.taxes
    taxes_paid_signed = -(state.taxes + state.dividend_tax)
    # equity - net_deposits - dividends - fees - cash taxes - realized - unrealized = 0
    identity = (
        equity
        - (state.deposits - state.withdrawals)
        - state.dividends
        - fees_signed
        - cash_taxes_signed
        - state.realized
        - unrealized
    )

    flows: list[tuple[date, float]] = [(d, float(a)) for d, a in state.deposit_flows]
    if equity != 0 or flows:
        flows.append((as_of, float(equity)))
    rate = xirr(flows)

    return BrokerSummaryOut(
        account_id=account_id,
        as_of=as_of,
        currency=currency,
        cash=state.cash,
        market_value=market_value,
        equity=equity,
        deposits=state.deposits,
        withdrawals=state.withdrawals,
        dividends=state.dividends,
        fees=fees_signed,
        taxes=taxes_paid_signed,
        realized=state.realized,
        unrealized=unrealized,
        remaining_cost=state.remaining_cost,
        identity=identity,
        xirr=rate,
        missing_prices=[p.ticker for p in positions if p.missing_price],
    )


def _in_scope(op_date: date, as_of: date, year: int | None) -> bool:
    if op_date > as_of:
        return False
    return year is None or op_date.year == year


def operation_years(db: Session, account_id: str, as_of: date) -> list[int]:
    """Calendar years from the as-of year back to the first operation."""
    first = OperationRepository(db).earliest_for_account(account_id)
    if first is None or first > as_of:
        return []
    return list(range(as_of.year, first.year - 1, -1))


def _income_by_period(
    ops: list[Operation],
    state: LedgerState,
    as_of: date,
    key_fmt: str,
    year: int | None = None,
) -> list[IncomeItemOut]:
    buckets: dict[str, dict[str, Decimal]] = {}
    for op in sorted(ops, key=lambda item: item.op_date):
        if not _in_scope(op.op_date, as_of, year):
            continue
        key = op.op_date.strftime(key_fmt)
        bucket = buckets.setdefault(key, {"dividends": ZERO, "fees": ZERO, "realized": ZERO})
        if op.type.value == "dividend":
            bucket["dividends"] += Decimal(op.amount)
        elif op.type.value in {"fee", "tax"}:
            bucket["fees"] += Decimal(op.amount)
    for trade in state.realized_trades:
        if not _in_scope(trade.op_date, as_of, year):
            continue
        key = trade.op_date.strftime(key_fmt)
        bucket = buckets.setdefault(key, {"dividends": ZERO, "fees": ZERO, "realized": ZERO})
        bucket["realized"] += trade.realized
    return [
        IncomeItemOut(key=key, dividends=bucket["dividends"], fees=-bucket["fees"], realized=bucket["realized"])
        for key, bucket in sorted(buckets.items())
    ]


def _income_by_ticker(
    ops: list[Operation],
    state: LedgerState,
    as_of: date,
    year: int | None = None,
) -> list[IncomeItemOut]:
    dividends: dict[str, Decimal] = {}
    realized: dict[str, Decimal] = {}
    fees = ZERO
    for op in ops:
        if not _in_scope(op.op_date, as_of, year):
            continue
        if op.type.value == "dividend" and op.instrument is not None:
            ticker = op.instrument.ticker
            dividends[ticker] = dividends.get(ticker, ZERO) + Decimal(op.amount)
        elif op.type.value in {"fee", "tax"}:
            fees += Decimal(op.amount)
    for trade in state.realized_trades:
        if not _in_scope(trade.op_date, as_of, year):
            continue
        realized[trade.ticker] = realized.get(trade.ticker, ZERO) + trade.realized
    rows = [
        IncomeItemOut(
            key=ticker,
            dividends=dividends.get(ticker, ZERO),
            fees=ZERO,
            realized=realized.get(ticker, ZERO),
        )
        for ticker in sorted(set(dividends) | set(realized))
    ]
    if fees:
        rows.append(IncomeItemOut(key="_fees", dividends=ZERO, fees=-fees, realized=ZERO))
    return rows


def build_income(
    db: Session,
    account_id: str,
    as_of: date,
    group: str = "ticker",
    year: int | None = None,
) -> list[IncomeItemOut]:
    ops = OperationRepository(db).list_for_account(account_id)
    state = replay(ops, as_of=as_of)
    if group == "month":
        return _income_by_period(ops, state, as_of, "%Y-%m", year)
    if group == "year":
        return _income_by_period(ops, state, as_of, "%Y", year)
    return _income_by_ticker(ops, state, as_of, year)


def build_realized(
    db: Session,
    account_id: str,
    as_of: date,
    year: int | None = None,
) -> list[RealizedTradeOut]:
    ops = OperationRepository(db).list_for_account(account_id)
    state = replay(ops, as_of=as_of)
    return [
        RealizedTradeOut(
            op_date=t.op_date,
            ticker=t.ticker,
            quantity=t.quantity,
            price=t.price,
            amount=t.amount,
            avg_cost=t.avg_cost,
            realized=t.realized,
        )
        for t in state.realized_trades
        if _in_scope(t.op_date, as_of, year)
    ]


def build_history(db: Session, account_id: str, dates: list[date]) -> list[HistoryPointOut]:
    """Build daily cost history. Ledger is replayed on change days and forward-filled."""
    if not dates:
        return []

    ops = OperationRepository(db).list_for_account(account_id)
    op_days = {op.op_date for op in ops}

    def snapshot(as_of: date) -> HistoryPointOut:
        state = replay(ops, as_of=as_of)
        net_deposits = state.deposits - state.withdrawals
        return HistoryPointOut(
            date=as_of,
            cash=state.cash,
            market_value=ZERO,
            equity=ZERO,
            remaining_cost=state.remaining_cost,
            deposits=state.deposits,
            withdrawals=state.withdrawals,
            net_deposits=net_deposits,
            dividends=state.dividends,
            fees=-(state.fees + state.taxes),
            realized=state.realized,
            unrealized=ZERO,
        )

    # Replay on first day, last day, and every day with operations; forward-fill the rest.
    change_days = {dates[0], dates[-1]} | {d for d in dates if d in op_days}
    cached = {d: snapshot(d) for d in sorted(change_days)}

    points: list[HistoryPointOut] = []
    last = cached[dates[0]]
    for d in dates:
        if d in cached:
            last = cached[d]
        points.append(last.model_copy(update={"date": d}))
    return points
