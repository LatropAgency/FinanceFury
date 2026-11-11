from datetime import date, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

from app.models.entities import AccountKind
from app.schemas.domain import AccountOut, CapitalComponentOut
from app.services.capital import _convert_to_reporting, attach_component_amounts
from app.services.cbr import CbrService


def test_convert_rub_to_usd():
    cbr = MagicMock(spec=CbrService)
    cbr.ensure_rate.return_value = Decimal("80")
    cbr.get_rate.return_value = Decimal("80")

    result = _convert_to_reporting(
        cbr,
        amount=Decimal("8000"),
        currency="RUB",
        reporting="USD",
        as_of=date(2026, 11, 1),
    )
    assert result == Decimal("100")


def test_haircut_math():
    native = Decimal("1000")
    haircut = Decimal("0.35")
    after = native * (Decimal("1") - haircut)
    assert after == Decimal("650")


def _account(
    account_id: str,
    name: str,
    kind: AccountKind,
    currency: str,
    *,
    parent_id: str | None = None,
    is_group: bool = False,
) -> AccountOut:
    return AccountOut(
        id=account_id,
        name=name,
        kind=kind,
        currency=currency,
        include_in_capital=True,
        haircut_pct=Decimal("0"),
        parent_id=parent_id,
        created_at=datetime(2026, 1, 1),
        child_count=2 if is_group else 0,
        is_group=is_group,
        can_delete=not is_group,
    )


def _component(
    account_id: str,
    name: str,
    kind: AccountKind,
    currency: str,
    native: str,
    reporting: str,
    parent_id: str | None = None,
) -> CapitalComponentOut:
    return CapitalComponentOut(
        account_id=account_id,
        name=name,
        kind=kind,
        currency=currency,
        amount_native=Decimal(native),
        amount_reporting=Decimal(reporting),
        haircut_pct=Decimal("0"),
        parent_id=parent_id,
        parent_name="Cash" if parent_id else None,
    )


def test_attach_component_amounts_rolls_groups_up_from_leaves():
    group = _account("cash", "Cash", AccountKind.cash, "RUB", is_group=True)
    rub = _account("rub", "Cash RUB", AccountKind.cash, "RUB", parent_id="cash")
    usd = _account("usd", "Cash USD", AccountKind.cash, "USD", parent_id="cash")
    broker = _account("broker", "Broker", AccountKind.broker, "RUB")
    excluded = _account("note", "Note", AccountKind.other, "RUB")
    same_group = _account("bank", "Bank", AccountKind.bank, "EUR", is_group=True)
    same_group.child_count = 1
    eur = _account("eur", "Bank EUR", AccountKind.bank, "EUR", parent_id="bank")

    rows = attach_component_amounts(
        [group, rub, usd, broker, excluded, same_group, eur],
        [
            _component("rub", "Cash RUB", AccountKind.cash, "RUB", "100", "100", "cash"),
            _component("usd", "Cash USD", AccountKind.cash, "USD", "2", "160", "cash"),
            _component("broker", "Broker", AccountKind.broker, "RUB", "50", "50"),
            _component("eur", "Bank EUR", AccountKind.bank, "EUR", "8", "800", "bank"),
        ],
        as_of=date(2026, 11, 4),
    )
    by_id = {row.id: row for row in rows}

    assert by_id["rub"].amount_native == Decimal("100")
    assert by_id["rub"].amount_reporting == Decimal("100")
    assert by_id["cash"].amount_reporting == Decimal("260")
    assert by_id["cash"].amount_native is None
    assert by_id["broker"].amount_reporting == Decimal("50")
    assert by_id["broker"].parent_id is None
    assert by_id["note"].amount_reporting is None
    assert by_id["note"].components_as_of == date(2026, 11, 4)
    assert by_id["bank"].amount_native == Decimal("8")
    assert by_id["bank"].amount_reporting == Decimal("800")


def test_payable_sign():
    account = SimpleNamespace(kind=AccountKind.payable, haircut_pct=Decimal("0"))
    native = Decimal("100")
    after = native * (Decimal("1") - Decimal(account.haircut_pct or 0))
    if account.kind == AccountKind.payable:
        after = -abs(after)
    assert after == Decimal("-100")
