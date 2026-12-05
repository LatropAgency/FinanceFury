from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy.orm import Session

from app.models.entities import Operation, OperationType
from app.repositories import (
    AccountRepository,
    FxRepository,
    InstrumentRepository,
    OperationRepository,
    PriceRepository,
)
from app.schemas.domain import (
    BrokerSummaryOut,
    HistoryPointOut,
    IncomeItemOut,
    PositionOut,
    RealizedTradeOut,
)
from app.services.cbr import CbrClient, CbrService
from app.services.fx_convert import convert_amount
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


def _account_currency(db: Session, account_id: str) -> str:
    account = AccountRepository(db).get_by_id(account_id)
    return (account.currency if account else "RUB").upper()


def _cbr_service(db: Session) -> tuple[CbrService, CbrClient]:
    client = CbrClient()
    return CbrService(fx_repo=FxRepository(db), client=client), client


def _cx(
    cbr: CbrService | None,
    amount: Decimal,
    *,
    native: str,
    reporting: str,
    on: date,
) -> Decimal:
    if cbr is None or native.upper() == reporting.upper():
        return amount
    return convert_amount(
        cbr,
        amount=amount,
        from_currency=native,
        to_currency=reporting,
        as_of=on,
    )


def _sum_ops_converted(
    cbr: CbrService | None,
    ops: list[Operation],
    *,
    types: set[str],
    native: str,
    reporting: str,
    as_of: date,
    year: int | None = None,
) -> Decimal:
    total = ZERO
    for op in ops:
        if op.type.value not in types:
            continue
        if not _in_scope(op.op_date, as_of, year):
            continue
        total += _cx(cbr, Decimal(op.amount), native=native, reporting=reporting, on=op.op_date)
    return total


def _sum_realized_converted(
    cbr: CbrService | None,
    state: LedgerState,
    *,
    native: str,
    reporting: str,
    as_of: date,
    year: int | None = None,
) -> Decimal:
    total = ZERO
    for trade in state.realized_trades:
        if not _in_scope(trade.op_date, as_of, year):
            continue
        total += _cx(cbr, trade.realized, native=native, reporting=reporting, on=trade.op_date)
    return total


def _dividends_by_ticker_converted(
    cbr: CbrService | None,
    ops: list[Operation],
    *,
    native: str,
    reporting: str,
    as_of: date,
    year: int | None = None,
) -> dict[str, Decimal]:
    dividends: dict[str, Decimal] = {}
    for op in ops:
        if not _in_scope(op.op_date, as_of, year):
            continue
        if op.type.value != "dividend" or op.instrument is None:
            continue
        ticker = op.instrument.ticker
        dividends[ticker] = dividends.get(ticker, ZERO) + _cx(
            cbr,
            Decimal(op.amount),
            native=native,
            reporting=reporting,
            on=op.op_date,
        )
    return dividends


def _realized_by_ticker_converted(
    cbr: CbrService | None,
    state: LedgerState,
    *,
    native: str,
    reporting: str,
    as_of: date,
    year: int | None = None,
) -> dict[str, Decimal]:
    realized: dict[str, Decimal] = {}
    for trade in state.realized_trades:
        if not _in_scope(trade.op_date, as_of, year):
            continue
        realized[trade.ticker] = realized.get(trade.ticker, ZERO) + _cx(
            cbr,
            trade.realized,
            native=native,
            reporting=reporting,
            on=trade.op_date,
        )
    return realized


def _dated_net_deposits_by_day(
    cbr: CbrService | None,
    ops: list[Operation],
    *,
    native: str,
    reporting: str,
) -> dict[date, Decimal]:
    """Running net deposits converted at each deposit/withdrawal date."""
    running = ZERO
    by_day: dict[date, Decimal] = {}
    for op in sorted(ops, key=lambda item: (item.op_date, item.type.value, item.id)):
        if op.type == OperationType.deposit:
            running += _cx(cbr, Decimal(op.amount), native=native, reporting=reporting, on=op.op_date)
            by_day[op.op_date] = running
        elif op.type == OperationType.withdrawal:
            running -= _cx(cbr, Decimal(op.amount), native=native, reporting=reporting, on=op.op_date)
            by_day[op.op_date] = running
    return by_day


def _forward_fill_amount(by_day: dict[date, Decimal], day: date) -> Decimal:
    if not by_day:
        return ZERO
    if day in by_day:
        return by_day[day]
    prior = [d for d in by_day if d <= day]
    if not prior:
        return ZERO
    return by_day[max(prior)]


def build_positions(
    db: Session,
    account_id: str,
    as_of: date,
    *,
    currency: str | None = None,
) -> list[PositionOut]:
    native = _account_currency(db, account_id)
    reporting = (currency or native).upper()
    needs_fx = reporting != native
    cbr: CbrService | None = None
    client: CbrClient | None = None
    if needs_fx:
        cbr, client = _cbr_service(db)

    try:
        ops = OperationRepository(db).list_for_account(account_id)
        state = replay(ops, as_of=as_of)
        instruments = InstrumentRepository(db).ticker_map()
        prices = PriceRepository(db)
        rows: list[PositionOut] = []
        mv_total = ZERO

        dividends_by_ticker = _dividends_by_ticker_converted(
            cbr, ops, native=native, reporting=reporting, as_of=as_of
        )
        realized_by_ticker = _realized_by_ticker_converted(
            cbr, state, native=native, reporting=reporting, as_of=as_of
        )

        provisional: list[dict] = []
        for ticker, lot in state.positions.items():
            if lot.quantity == 0:
                continue
            inst = instruments.get(ticker)
            price_row = prices.get_as_of(inst.id, as_of) if inst else None
            price = Decimal(price_row.price) if price_row else None
            mv = (price * lot.quantity) if price is not None else None
            cost = lot.cost
            if needs_fx:
                cost = _cx(cbr, cost, native=native, reporting=reporting, on=as_of)
                if price is not None:
                    price = _cx(cbr, price, native=native, reporting=reporting, on=as_of)
                if mv is not None:
                    mv = _cx(cbr, mv, native=native, reporting=reporting, on=as_of)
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
                    "average_price": (
                        _cx(cbr, lot.average, native=native, reporting=reporting, on=as_of)
                        if needs_fx
                        else lot.average
                    ),
                    "cost": cost,
                    "price": price,
                    "price_date": price_row.date if price_row else None,
                    "market_value": mv,
                    "unrealized": (mv - cost) if mv is not None else None,
                    "realized": realized_by_ticker.get(ticker, ZERO),
                    "dividends": dividends_by_ticker.get(ticker, ZERO),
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
    finally:
        if client is not None:
            client.close()


def build_summary(
    db: Session,
    account_id: str,
    as_of: date,
    currency: str = "RUB",
) -> BrokerSummaryOut:
    native = _account_currency(db, account_id)
    reporting = currency.upper()
    needs_fx = reporting != native
    cbr: CbrService | None = None
    client: CbrClient | None = None
    if needs_fx:
        cbr, client = _cbr_service(db)

    try:
        ops = OperationRepository(db).list_for_account(account_id)
        state = replay(ops, as_of=as_of)
        native_positions = build_positions(db, account_id, as_of)
        native_market_value = sum((p.market_value or ZERO for p in native_positions), ZERO)
        native_unrealized = sum(
            (p.unrealized or ZERO for p in native_positions if p.unrealized is not None),
            ZERO,
        )
        native_equity = native_market_value + state.cash
        native_identity = (
            native_equity
            - (state.deposits - state.withdrawals)
            - state.dividends
            - (-state.fees)
            - (-state.taxes)
            - state.realized
            - native_unrealized
        )

        positions = (
            build_positions(db, account_id, as_of, currency=reporting)
            if needs_fx
            else native_positions
        )
        market_value = sum((p.market_value or ZERO for p in positions), ZERO)
        unrealized = sum((p.unrealized or ZERO for p in positions if p.unrealized is not None), ZERO)

        cash = _cx(cbr, state.cash, native=native, reporting=reporting, on=as_of)
        equity = market_value + cash
        remaining_cost = _cx(cbr, state.remaining_cost, native=native, reporting=reporting, on=as_of)

        deposits = _sum_ops_converted(
            cbr, ops, types={"deposit"}, native=native, reporting=reporting, as_of=as_of
        )
        withdrawals = _sum_ops_converted(
            cbr, ops, types={"withdrawal"}, native=native, reporting=reporting, as_of=as_of
        )
        dividends = _sum_ops_converted(
            cbr, ops, types={"dividend"}, native=native, reporting=reporting, as_of=as_of
        )
        fees_paid = _sum_ops_converted(
            cbr, ops, types={"fee"}, native=native, reporting=reporting, as_of=as_of
        )
        cash_taxes = _sum_ops_converted(
            cbr, ops, types={"tax"}, native=native, reporting=reporting, as_of=as_of
        )
        # Dividend withholding sits on dividend ops; keep parity with native summary sign.
        dividend_tax = ZERO
        for op in ops:
            if not _in_scope(op.op_date, as_of, None):
                continue
            if op.type.value == "dividend" and op.tax is not None:
                dividend_tax += _cx(cbr, Decimal(op.tax), native=native, reporting=reporting, on=op.op_date)

        fees_signed = -fees_paid
        taxes_paid_signed = -(cash_taxes + dividend_tax)
        realized = _sum_realized_converted(
            cbr, state, native=native, reporting=reporting, as_of=as_of
        )
        identity = _cx(cbr, native_identity, native=native, reporting=reporting, on=as_of)

        # deposit_flows are investor-perspective signed (deposits negative).
        flows: list[tuple[date, float]] = [
            (flow_date, float(_cx(cbr, Decimal(amount), native=native, reporting=reporting, on=flow_date)))
            for flow_date, amount in state.deposit_flows
            if flow_date <= as_of
        ]
        if equity != 0 or flows:
            flows.append((as_of, float(equity)))
        rate = xirr(flows)

        return BrokerSummaryOut(
            account_id=account_id,
            as_of=as_of,
            currency=reporting,
            cash=cash,
            market_value=market_value,
            equity=equity,
            deposits=deposits,
            withdrawals=withdrawals,
            dividends=dividends,
            fees=fees_signed,
            taxes=taxes_paid_signed,
            realized=realized,
            unrealized=unrealized,
            remaining_cost=remaining_cost,
            identity=identity,
            xirr=rate,
            missing_prices=[p.ticker for p in positions if p.missing_price],
        )
    finally:
        if client is not None:
            client.close()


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
    cbr: CbrService | None,
    ops: list[Operation],
    state: LedgerState,
    as_of: date,
    key_fmt: str,
    *,
    native: str,
    reporting: str,
    year: int | None = None,
) -> list[IncomeItemOut]:
    buckets: dict[str, dict[str, Decimal]] = {}
    for op in sorted(ops, key=lambda item: item.op_date):
        if not _in_scope(op.op_date, as_of, year):
            continue
        key = op.op_date.strftime(key_fmt)
        bucket = buckets.setdefault(key, {"dividends": ZERO, "fees": ZERO, "realized": ZERO})
        if op.type.value == "dividend":
            bucket["dividends"] += _cx(
                cbr, Decimal(op.amount), native=native, reporting=reporting, on=op.op_date
            )
        elif op.type.value in {"fee", "tax"}:
            bucket["fees"] += _cx(
                cbr, Decimal(op.amount), native=native, reporting=reporting, on=op.op_date
            )
    for trade in state.realized_trades:
        if not _in_scope(trade.op_date, as_of, year):
            continue
        key = trade.op_date.strftime(key_fmt)
        bucket = buckets.setdefault(key, {"dividends": ZERO, "fees": ZERO, "realized": ZERO})
        bucket["realized"] += _cx(
            cbr, trade.realized, native=native, reporting=reporting, on=trade.op_date
        )
    return [
        IncomeItemOut(key=key, dividends=bucket["dividends"], fees=-bucket["fees"], realized=bucket["realized"])
        for key, bucket in sorted(buckets.items())
    ]


def _income_by_ticker(
    cbr: CbrService | None,
    ops: list[Operation],
    state: LedgerState,
    as_of: date,
    *,
    native: str,
    reporting: str,
    year: int | None = None,
) -> list[IncomeItemOut]:
    dividends = _dividends_by_ticker_converted(
        cbr, ops, native=native, reporting=reporting, as_of=as_of, year=year
    )
    realized = _realized_by_ticker_converted(
        cbr, state, native=native, reporting=reporting, as_of=as_of, year=year
    )
    fees = _sum_ops_converted(
        cbr, ops, types={"fee", "tax"}, native=native, reporting=reporting, as_of=as_of, year=year
    )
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
    *,
    currency: str | None = None,
) -> list[IncomeItemOut]:
    native = _account_currency(db, account_id)
    reporting = (currency or native).upper()
    needs_fx = reporting != native
    cbr: CbrService | None = None
    client: CbrClient | None = None
    if needs_fx:
        cbr, client = _cbr_service(db)
    try:
        ops = OperationRepository(db).list_for_account(account_id)
        state = replay(ops, as_of=as_of)
        if group == "month":
            return _income_by_period(
                cbr, ops, state, as_of, "%Y-%m", native=native, reporting=reporting, year=year
            )
        if group == "year":
            return _income_by_period(
                cbr, ops, state, as_of, "%Y", native=native, reporting=reporting, year=year
            )
        return _income_by_ticker(
            cbr, ops, state, as_of, native=native, reporting=reporting, year=year
        )
    finally:
        if client is not None:
            client.close()


def build_realized(
    db: Session,
    account_id: str,
    as_of: date,
    year: int | None = None,
    *,
    currency: str | None = None,
) -> list[RealizedTradeOut]:
    native = _account_currency(db, account_id)
    reporting = (currency or native).upper()
    needs_fx = reporting != native
    cbr: CbrService | None = None
    client: CbrClient | None = None
    if needs_fx:
        cbr, client = _cbr_service(db)
    try:
        ops = OperationRepository(db).list_for_account(account_id)
        state = replay(ops, as_of=as_of)
        return [
            RealizedTradeOut(
                op_date=t.op_date,
                ticker=t.ticker,
                quantity=t.quantity,
                price=_cx(cbr, t.price, native=native, reporting=reporting, on=t.op_date),
                amount=_cx(cbr, t.amount, native=native, reporting=reporting, on=t.op_date),
                avg_cost=_cx(cbr, t.avg_cost, native=native, reporting=reporting, on=t.op_date),
                realized=_cx(cbr, t.realized, native=native, reporting=reporting, on=t.op_date),
            )
            for t in state.realized_trades
            if _in_scope(t.op_date, as_of, year)
        ]
    finally:
        if client is not None:
            client.close()


def build_history(
    db: Session,
    account_id: str,
    dates: list[date],
    *,
    currency: str | None = None,
) -> list[HistoryPointOut]:
    """Build daily cost history. Ledger is replayed on change days and forward-filled.

    When ``currency`` differs from the account currency:
    - remaining cost / cash are converted with that day's FX rate
    - net deposits accumulate deposit/withdrawal amounts converted on each op date
    """
    if not dates:
        return []

    native = _account_currency(db, account_id)
    reporting = (currency or native).upper()
    needs_fx = reporting != native
    cbr: CbrService | None = None
    client: CbrClient | None = None
    if needs_fx:
        cbr, client = _cbr_service(db)

    try:
        ops = OperationRepository(db).list_for_account(account_id)
        op_days = {op.op_date for op in ops}
        net_by_day = _dated_net_deposits_by_day(cbr, ops, native=native, reporting=reporting)

        def snapshot(as_of: date) -> tuple[dict[str, Decimal], HistoryPointOut]:
            state = replay(ops, as_of=as_of)
            native_snap = {
                "cash": state.cash,
                "remaining_cost": state.remaining_cost,
            }
            if not needs_fx:
                point = HistoryPointOut(
                    date=as_of,
                    cash=state.cash,
                    market_value=ZERO,
                    equity=ZERO,
                    remaining_cost=state.remaining_cost,
                    deposits=state.deposits,
                    withdrawals=state.withdrawals,
                    net_deposits=state.deposits - state.withdrawals,
                    dividends=state.dividends,
                    fees=-(state.fees + state.taxes),
                    realized=state.realized,
                    unrealized=ZERO,
                )
                return native_snap, point

            point = HistoryPointOut(
                date=as_of,
                cash=_cx(cbr, state.cash, native=native, reporting=reporting, on=as_of),
                market_value=ZERO,
                equity=ZERO,
                remaining_cost=_cx(
                    cbr, state.remaining_cost, native=native, reporting=reporting, on=as_of
                ),
                deposits=_sum_ops_converted(
                    cbr, ops, types={"deposit"}, native=native, reporting=reporting, as_of=as_of
                ),
                withdrawals=_sum_ops_converted(
                    cbr, ops, types={"withdrawal"}, native=native, reporting=reporting, as_of=as_of
                ),
                net_deposits=_forward_fill_amount(net_by_day, as_of),
                dividends=_sum_ops_converted(
                    cbr, ops, types={"dividend"}, native=native, reporting=reporting, as_of=as_of
                ),
                fees=-_sum_ops_converted(
                    cbr, ops, types={"fee", "tax"}, native=native, reporting=reporting, as_of=as_of
                ),
                realized=_sum_realized_converted(
                    cbr, state, native=native, reporting=reporting, as_of=as_of
                ),
                unrealized=ZERO,
            )
            return native_snap, point

        # Replay on first day, last day, and every day with operations; forward-fill the rest.
        change_days = {dates[0], dates[-1]} | {d for d in dates if d in op_days}
        cached = {d: snapshot(d) for d in sorted(change_days)}

        points: list[HistoryPointOut] = []
        last_native, last_point = cached[dates[0]]
        for d in dates:
            if d in cached:
                last_native, last_point = cached[d]
                points.append(last_point)
                continue
            if needs_fx:
                points.append(
                    last_point.model_copy(
                        update={
                            "date": d,
                            "cash": _cx(
                                cbr, last_native["cash"], native=native, reporting=reporting, on=d
                            ),
                            "remaining_cost": _cx(
                                cbr,
                                last_native["remaining_cost"],
                                native=native,
                                reporting=reporting,
                                on=d,
                            ),
                            "net_deposits": _forward_fill_amount(net_by_day, d),
                        }
                    )
                )
            else:
                points.append(last_point.model_copy(update={"date": d}))
        return points
    finally:
        if client is not None:
            client.close()
