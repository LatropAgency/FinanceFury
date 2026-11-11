from datetime import date
from decimal import Decimal
from types import SimpleNamespace

from app.models.entities import OperationType
from app.services.ledger import replay


def _op(**kwargs):
    instrument = None
    ticker = kwargs.pop("ticker", None)
    if ticker:
        instrument = SimpleNamespace(ticker=ticker)
    defaults = {
        "id": kwargs.get("id", "1"),
        "op_date": date(2024, 1, 1),
        "op_time": None,
        "seq": 0,
        "type": OperationType.buy,
        "instrument": instrument,
        "quantity": Decimal("0"),
        "price": Decimal("0"),
        "amount": Decimal("0"),
    }
    defaults.update(kwargs)
    return SimpleNamespace(**defaults)


def test_average_cost_after_partial_sell():
    ops = [
        _op(id="1", seq=0, type=OperationType.deposit, amount=Decimal("10000"), ticker=None),
        _op(
            id="2",
            seq=1,
            type=OperationType.buy,
            ticker="GAZP",
            quantity=Decimal("100"),
            price=Decimal("100"),
            amount=Decimal("10000"),
        ),
        _op(
            id="3",
            seq=2,
            op_date=date(2024, 2, 1),
            type=OperationType.sell,
            ticker="GAZP",
            quantity=Decimal("40"),
            price=Decimal("120"),
            amount=Decimal("4800"),
        ),
        _op(
            id="4",
            seq=3,
            op_date=date(2024, 3, 1),
            type=OperationType.buy,
            ticker="GAZP",
            quantity=Decimal("20"),
            price=Decimal("80"),
            amount=Decimal("1600"),
        ),
    ]
    state = replay(ops)
    lot = state.positions["GAZP"]
    # After sell 40 of 100 @100: qty 60 cost 6000; buy 20@80 -> qty 80 cost 7600; avg 95
    assert lot.quantity == Decimal("80")
    assert lot.cost == Decimal("7600")
    assert lot.average == Decimal("95")
    assert state.realized == Decimal("800")  # 4800 - 40*100


def test_identity_components():
    ops = [
        _op(id="1", seq=0, type=OperationType.deposit, amount=Decimal("1000"), ticker=None),
        _op(
            id="2",
            seq=1,
            type=OperationType.buy,
            ticker="SBER",
            quantity=Decimal("10"),
            price=Decimal("100"),
            amount=Decimal("1000"),
        ),
        _op(
            id="3",
            seq=2,
            type=OperationType.dividend,
            ticker="SBER",
            amount=Decimal("50"),
        ),
        _op(id="4", seq=3, type=OperationType.fee, amount=Decimal("5"), ticker=None),
    ]
    state = replay(ops)
    assert state.cash == Decimal("45")
    assert state.deposits == Decimal("1000")
    assert state.dividends == Decimal("50")
    assert state.fees == Decimal("5")
    assert state.positions["SBER"].quantity == Decimal("10")
    assert state.positions["SBER"].cost == Decimal("1000")


def test_dividend_withholding_is_tracked_separately_from_cash():
    ops = [
        _op(
            id="1",
            seq=0,
            type=OperationType.dividend,
            ticker="SBER",
            amount=Decimal("870"),
            tax=Decimal("130"),
        ),
    ]
    state = replay(ops)
    assert state.cash == Decimal("870")
    assert state.dividends == Decimal("870")
    assert state.dividend_tax == Decimal("130")
    assert state.taxes == Decimal("0")
