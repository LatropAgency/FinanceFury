from __future__ import annotations

from datetime import date
from decimal import Decimal

from app.services.cbr import CbrService

ZERO = Decimal("0")


def convert_amount(
    cbr: CbrService,
    *,
    amount: Decimal,
    from_currency: str,
    to_currency: str,
    as_of: date,
) -> Decimal:
    """Convert amount using the FX rate on ``as_of`` (RUB-per-unit CBR style)."""
    source = from_currency.upper()
    target = to_currency.upper()
    if source == target:
        return amount
    if source == "RUB" and target != "RUB":
        rate = cbr.ensure_rate(target, as_of) or cbr.get_rate(target, as_of)
        if rate is None or rate == 0:
            return ZERO
        return amount / rate
    if target == "RUB" and source != "RUB":
        rate = cbr.ensure_rate(source, as_of) or cbr.get_rate(source, as_of)
        if rate is None:
            return ZERO
        return amount * rate
    from_rate = cbr.ensure_rate(source, as_of) or cbr.get_rate(source, as_of)
    to_rate = cbr.ensure_rate(target, as_of) or cbr.get_rate(target, as_of)
    if from_rate is None or to_rate is None or to_rate == 0:
        return ZERO
    return (amount * from_rate) / to_rate
