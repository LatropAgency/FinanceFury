from datetime import date
from decimal import Decimal
from unittest.mock import MagicMock

from app.services.cbr import CbrService
from app.services.fx_convert import convert_amount


def test_convert_rub_to_usd_uses_as_of_rate():
    cbr = MagicMock(spec=CbrService)
    cbr.ensure_rate.return_value = Decimal("80")
    cbr.get_rate.return_value = Decimal("80")

    result = convert_amount(
        cbr,
        amount=Decimal("8000"),
        from_currency="RUB",
        to_currency="USD",
        as_of=date(2026, 11, 1),
    )
    assert result == Decimal("100")


def test_convert_same_currency_is_identity():
    cbr = MagicMock(spec=CbrService)
    result = convert_amount(
        cbr,
        amount=Decimal("12.5"),
        from_currency="USD",
        to_currency="USD",
        as_of=date(2026, 11, 1),
    )
    assert result == Decimal("12.5")
    cbr.ensure_rate.assert_not_called()
