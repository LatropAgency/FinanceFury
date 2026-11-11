from datetime import date
from decimal import Decimal

from app.services.formulas import evaluate_formula


def test_bs_days_receivable_example() -> None:
    as_of = date(2026, 11, 2)
    formula = 'БС(10%/365; DAYS($F29; "2024.02.13"); 0; -8000; 0)'
    value = evaluate_formula(formula, as_of=as_of)

    rate = Decimal("0.10") / Decimal("365")
    nper = Decimal((as_of - date(2024, 2, 13)).days)
    expected = Decimal("8000") * ((Decimal("1") + rate) ** nper)
    assert abs(value - expected) < Decimal("0.0000001")


def test_fv_english_alias_and_asof() -> None:
    as_of = date(2024, 2, 23)
    value = evaluate_formula('FV(10%/365; DAYS(ASOF; "2024.02.13"); 0; -1000; 0)', as_of=as_of)
    rate = Decimal("0.10") / Decimal("365")
    expected = Decimal("1000") * ((Decimal("1") + rate) ** Decimal("10"))
    assert abs(value - expected) < Decimal("0.0000001")
