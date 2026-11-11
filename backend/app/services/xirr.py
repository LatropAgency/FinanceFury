from __future__ import annotations

from datetime import date


def xirr(cashflows: list[tuple[date, float]], guess: float = 0.1) -> float | None:
    """Newton XIRR with bisection fallback. Cashflows as (date, amount)."""
    if len(cashflows) < 2:
        return None
    flows = sorted(cashflows, key=lambda item: item[0])
    if all(amount == 0 for _, amount in flows):
        return None
    has_pos = any(amount > 0 for _, amount in flows)
    has_neg = any(amount < 0 for _, amount in flows)
    if not (has_pos and has_neg):
        return None

    t0 = flows[0][0]

    def npv(rate: float) -> float:
        total = 0.0
        for d, amount in flows:
            years = (d - t0).days / 365.0
            total += amount / ((1.0 + rate) ** years)
        return total

    def dnpv(rate: float) -> float:
        total = 0.0
        for d, amount in flows:
            years = (d - t0).days / 365.0
            if years == 0:
                continue
            total -= years * amount / ((1.0 + rate) ** (years + 1.0))
        return total

    rate = guess
    for _ in range(50):
        value = npv(rate)
        deriv = dnpv(rate)
        if abs(deriv) < 1e-12:
            break
        next_rate = max(rate - value / deriv, -0.999999)
        if abs(next_rate - rate) < 1e-10:
            return next_rate
        rate = next_rate

    low, high = -0.9999, 10.0
    f_low, f_high = npv(low), npv(high)
    if f_low * f_high > 0:
        return rate if abs(npv(rate)) < 1e-4 else None
    for _ in range(100):
        mid = (low + high) / 2.0
        f_mid = npv(mid)
        if abs(f_mid) < 1e-8 or abs(high - low) < 1e-10:
            return mid
        if f_low * f_mid <= 0:
            high = mid
            f_high = f_mid
        else:
            low = mid
            f_low = f_mid
    return (low + high) / 2.0
