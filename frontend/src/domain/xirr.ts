/**
 * Port of backend/app/services/xirr.py — XIRR via Newton with bisection fallback.
 *
 * Deliberately pure-float (no Decimal): the Python source operates on IEEE-754
 * doubles, so JS number arithmetic reproduces it bit-for-bit. Dates are ISO
 * strings ("YYYY-MM-DD"); day counts come from Date.UTC epoch differences.
 */

export interface XirrFlow {
  /** ISO date "YYYY-MM-DD". */
  date: string;
  amount: number;
}

/** Epoch-ms day index for an ISO date (matches Python (d - t0).days exactly). */
function dayIndex(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

export function xirr(cashflows: readonly XirrFlow[], guess: number = 0.1): number | null {
  if (cashflows.length < 2) {
    return null;
  }
  // Python `sorted(..., key=lambda item: item[0])` — stable sort by date only.
  const flows = [...cashflows].sort((a, b) => dayIndex(a.date) - dayIndex(b.date));
  if (flows.every((f) => f.amount === 0)) {
    return null;
  }
  const hasPos = flows.some((f) => f.amount > 0);
  const hasNeg = flows.some((f) => f.amount < 0);
  if (!(hasPos && hasNeg)) {
    return null;
  }

  const t0 = dayIndex(flows[0].date);
  // Precompute year fractions once; Python recomputes per npv/dnpv call but
  // the arithmetic is deterministic, so caching is equivalent.
  const yearsList = flows.map((f) => (dayIndex(f.date) - t0) / 365.0);

  const npv = (rate: number): number => {
    let total = 0.0;
    for (let i = 0; i < flows.length; i++) {
      const years = yearsList[i];
      total += flows[i].amount / Math.pow(1.0 + rate, years);
    }
    return total;
  };

  const dnpv = (rate: number): number => {
    let total = 0.0;
    for (let i = 0; i < flows.length; i++) {
      const years = yearsList[i];
      if (years === 0) {
        continue;
      }
      total -= (years * flows[i].amount) / Math.pow(1.0 + rate, years + 1.0);
    }
    return total;
  };

  let rate = guess;
  for (let i = 0; i < 50; i++) {
    const value = npv(rate);
    const deriv = dnpv(rate);
    if (Math.abs(deriv) < 1e-12) {
      break;
    }
    const nextRate = Math.max(rate - value / deriv, -0.999999);
    if (Math.abs(nextRate - rate) < 1e-10) {
      return nextRate;
    }
    rate = nextRate;
  }

  let low = -0.9999;
  let high = 10.0;
  let fLow = npv(low);
  let fHigh = npv(high);
  if (fLow * fHigh > 0) {
    return Math.abs(npv(rate)) < 1e-4 ? rate : null;
  }
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2.0;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-8 || Math.abs(high - low) < 1e-10) {
      return mid;
    }
    if (fLow * fMid <= 0) {
      high = mid;
      fHigh = fMid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }
  return (low + high) / 2.0;
}