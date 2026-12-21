/**
 * Savings-goal projections (Phase 4) — pure math over scalar inputs (no Vue/
 * Dexie). Three monthly scenarios from today to the goal's target date:
 *
 * - "topup":    capital grows by the monthly contribution plus reinvested
 *               dividend income (Snowball: «с пополнениями»);
 * - "flat":     capital stays at today's level, dividends are spent
 *               («без пополнений»);
 * - "reinvest": only dividend income is reinvested («только реинвестирование
 *               дивидендов»).
 *
 * Dividend income scales with capital: income(cap) = annualForecast × cap / C0,
 * so compounding shows up in the "topup"/"reinvest" paths. Dividend forecasts
 * carry no payment dates (DividendForecastOut is per-ticker annual totals),
 * so income is spread evenly across months (annual ÷ 12).
 *
 * Money stays decimal-STRINGS at module boundaries (pyStr); arithmetic uses
 * the Python-parity PyDecimal helpers from ./decimal.
 */
import { Decimal } from "decimal.js";
import type { FxRateRecord, GoalType } from "../db/records";
import { convertAmount } from "./fx";
import type { ReadData } from "./readData";
import { buildCapitalSummary } from "./capital";
import { buildDividendForecast } from "./analytics";
import {
  type PyDecimal,
  pyDecimal,
  pyStr,
  pyAdd,
  pyMul,
  pyDiv,
  pyCmp,
} from "./decimal";

const ZERO: PyDecimal = pyDecimal("0");
const TWELVE = pyDecimal("12");

export type GoalScenario = "topup" | "flat" | "reinvest";

/** UI ordering: the three scenarios left-to-right in the toggle. */
export const GOAL_SCENARIOS: readonly GoalScenario[] = ["topup", "flat", "reinvest"];

export interface GoalProjectionInput {
  /** Today's net worth (buildCapitalSummary total), decimal string. */
  capital: string;
  /** Forecast annual dividend income (buildDividendForecast total), decimal string. */
  annualDividend: string;
  /** Monthly contribution, decimal string ("0" = none). */
  monthlyTopup: string;
  /** Goal target date, YYYY-MM-DD. */
  targetDate: string;
  /** Month anchor (today), YYYY-MM-DD. */
  asOf: string;
}

export interface GoalProjectionPoint {
  /** Month label, YYYY-MM (month-end of that projection step). */
  month: string;
  /** Projected net worth per scenario, decimal strings. */
  capital: Record<GoalScenario, string>;
  /** Annualized dividend income per scenario at that month, decimal strings. */
  income: Record<GoalScenario, string>;
}

export interface GoalProjectionOut {
  /** Whole months between asOf's month and targetDate's month (0 = due now/past). */
  monthsToTarget: number;
  /** Point at index 0 = today's level; one point per month up to the target. */
  points: GoalProjectionPoint[];
}

/** Month index (year×12 + month) of a YYYY-MM prefix — no Date arithmetic. */
function monthIndex(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return y * 12 + (m - 1);
}

function monthLabel(idx: number): string {
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return `${y}-${String(m).padStart(2, "0")}`;
}

/**
 * Annualized income if capital were `cap`: scales linearly from today's
 * forecast. With C0 ≤ 0 the ratio is undefined — income stays at the forecast
 * (a zero/negative base can't be scaled, and pyDiv would throw).
 */
function incomeAt(annual: PyDecimal, cap: PyDecimal, base: PyDecimal): PyDecimal {
  if (pyCmp(base, ZERO) <= 0) return annual;
  return pyDiv(pyMul(annual, cap), base);
}

export function projectGoal(input: GoalProjectionInput): GoalProjectionOut {
  const c0 = pyDecimal(input.capital);
  const annual = pyDecimal(input.annualDividend);
  const topup = pyDecimal(input.monthlyTopup);

  const fromIdx = monthIndex(input.asOf.slice(0, 7));
  const toIdx = monthIndex(input.targetDate.slice(0, 7));
  const monthsToTarget = Math.max(0, toIdx - fromIdx);

  const point = (
    month: string,
    capTop: PyDecimal,
    capRe: PyDecimal,
  ): GoalProjectionPoint => ({
    month,
    capital: {
      topup: pyStr(capTop),
      flat: pyStr(c0),
      reinvest: pyStr(capRe),
    },
    income: {
      topup: pyStr(incomeAt(annual, capTop, c0)),
      flat: pyStr(annual),
      reinvest: pyStr(incomeAt(annual, capRe, c0)),
    },
  });

  // Target due this month (or earlier): a single point at today's level.
  if (monthsToTarget === 0) {
    return { monthsToTarget: 0, points: [point(monthLabel(fromIdx), c0, c0)] };
  }

  const points: GoalProjectionPoint[] = [point(monthLabel(fromIdx), c0, c0)];
  let capTop = c0;
  let capRe = c0;
  for (let i = 1; i <= monthsToTarget; i += 1) {
    // One month of income at the start-of-month capital, reinvested.
    capTop = pyAdd(capTop, pyAdd(topup, pyDiv(incomeAt(annual, capTop, c0), TWELVE)));
    capRe = pyAdd(capRe, pyDiv(incomeAt(annual, capRe, c0), TWELVE));
    points.push(point(monthLabel(fromIdx + i), capTop, capRe));
  }
  return { monthsToTarget, points };
}

/**
 * Whether the last projected point of `scenario` reaches the goal `amount`
 * under the goal's metric (capital vs. annual dividend income).
 */
export function goalOnTrack(
  projection: GoalProjectionOut,
  scenario: GoalScenario,
  metric: GoalType,
  targetAmount: string,
): boolean {
  const last = projection.points[projection.points.length - 1];
  if (!last) return false;
  const value = metric === "capital" ? last.capital[scenario] : last.income[scenario];
  return pyCmp(pyDecimal(value), pyDecimal(targetAmount)) >= 0;
}

export interface GoalBaselines {
  /** Projection capital base (display currency, decimal string): the goal
   * account's value when its scope resolves, else total net worth. */
  capital: string;
  /** Forecast annual dividend income over the same scope (decimal string). */
  annualDividend: string;
  /** True when the goal's account scope resolved to a capital component. */
  scoped: boolean;
}

/**
 * Baselines for a goal projection — capital and dividend forecast scoped to
 * the goal's broker account. Legacy rows (no `account_id`) or ids that don't
 * resolve to a capital component (deleted, group, excluded) fall back to total
 * capital and all accounts, so old goals keep projecting as before.
 */
export function goalBaselines(
  data: ReadData,
  accountId: string | undefined,
  asOf: string,
  currency: string,
): GoalBaselines {
  const summary = buildCapitalSummary(data, asOf, currency);
  const component = accountId
    ? summary.components.find((c) => c.account_id === accountId)
    : undefined;
  const forecast = buildDividendForecast(
    data,
    component ? [accountId!] : data.accounts.map((a) => a.id),
    currency,
    asOf,
  );
  return {
    capital: component ? component.amount_reporting : summary.total,
    annualDividend: forecast.total,
    scoped: component !== undefined,
  };
}

/**
 * Convert a goal amount from the goal's own currency into `target` at the
 * `asOf` rate — decimal string in/out (money invariant). Rows saved before
 * `GoalRecord.currency` existed carry no currency and read as RUB. Missing
 * rate → "0" (convertAmount contract): display sites accept it, entry sites
 * (GoalSheet currency switch) must check `getRate` first and never zero input.
 */
export function convertGoalAmount(
  amount: string,
  currency: string | undefined,
  rates: readonly FxRateRecord[],
  target: string,
  asOf: string,
): string {
  return pyStr(convertAmount(rates, pyDecimal(amount), currency ?? "RUB", target, asOf));
}

/**
 * Goal-entry money precision: stored or converted values can carry full-
 * precision division results or exponent notation («0E+4» from 0 ÷ a 4-dp
 * rate); entry fields normalize to 2 decimals. Unparseable text is returned
 * unchanged — the form's own strict gate rejects junk.
 */
export function roundGoalMoney(amount: string): string {
  try {
    const d = new Decimal(amount);
    return d.isFinite() && !d.isNaN() ? d.toDecimalPlaces(2).toString() : amount;
  } catch {
    return amount;
  }
}