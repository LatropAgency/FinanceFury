from datetime import date

from app.services.xirr import xirr


def test_xirr_simple():
    flows = [
        (date(2024, 1, 1), -1000.0),
        (date(2025, 1, 1), 1100.0),
    ]
    rate = xirr(flows)
    assert rate is not None
    assert abs(rate - 0.1) < 0.001
