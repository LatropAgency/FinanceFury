/**
 * Monthly report rows + CSV export — Snowball "Отчет" parity subset: per-month
 * period start/end value, change, realized P&L, dividends, taxes, fees,
 * buy/sell turnover and deal counts, deposits/withdrawals. Money is converted
 * to the reporting currency through cached FX only (same rules as
 * buildSummary), stays a decimal string end-to-end, and serializes like
 * balancesCsv: utf-8-sig BOM, `;` delimiter, no trailing newline.
 *
 * Rows can be grouped (month/quarter/year) and filtered by period before
 * serialization — the CSV export mirrors exactly what the table shows.
 */
import { buildValueHistory } from "./analytics";
import { formatExportAmount } from "./balancesCsv";
import { convertAmount } from "./fx";
import { buildRealized } from "./portfolio";
import { type PyDecimal, pyAbs, pyAdd, pyDecimal, pyStr, pySub } from "./decimal";
import { type ReadData, opsForAccount } from "./readData";

const ZERO: PyDecimal = pyDecimal("0");

export type ReportGroup = "month" | "quarter" | "year";
export type ReportPeriod = "all" | "1y" | "3y" | "ytd";

/** One report column (a month, or a quarter/year bucket of months). */
export interface ReportRow {
  /** YYYY-MM, or the group key: YYYY-Qn / YYYY. */
  period: string;
  /** Value at period start (= previous period's value_end; first period: 0). */
  value_start: string;
  /** Period-end securities value; carried forward across quiet months. */
  value_end: string;
  /** value_end − value_start. */
  change: string;
  realized: string;
  /** Net dividend income (op.amount of dividend ops, FX-converted). */
  dividends: string;
  taxes: string;
  fees: string;
  buys: string;
  sells: string;
  trades: number;
  deposits: string;
  withdrawals: string;
}

/** Per-month aggregates in the reporting currency. */
interface MonthAgg {
  deposits: PyDecimal;
  withdrawals: PyDecimal;
  fees: PyDecimal;
  taxes: PyDecimal;
  buys: PyDecimal;
  sells: PyDecimal;
  trades: number;
  realized: PyDecimal;
  dividends: PyDecimal;
}

function emptyAgg(): MonthAgg {
  return {
    deposits: ZERO,
    withdrawals: ZERO,
    fees: ZERO,
    taxes: ZERO,
    buys: ZERO,
    sells: ZERO,
    trades: 0,
    realized: ZERO,
    dividends: ZERO,
  };
}

/**
 * Months = union of operation months and value-history months, ascending.
 * Corp-action types (split/spinoff/merge) carry no report column.
 */
export function buildMonthlyReportRows(
  data: ReadData,
  accountIds: readonly string[],
  reporting: string,
  asOf: string,
): ReportRow[] {
  const target = reporting.toUpperCase();
  const byMonth = new Map<string, MonthAgg>();
  const agg = (month: string): MonthAgg => {
    let a = byMonth.get(month);
    if (a === undefined) {
      a = emptyAgg();
      byMonth.set(month, a);
    }
    return a;
  };

  for (const accountId of accountIds) {
    const native = (data.accounts.find((a) => a.id === accountId)?.currency ?? target).toUpperCase();
    const rates = target !== native ? data.fxRates : null;
    const cx = (amount: PyDecimal, on: string): PyDecimal =>
      rates === null || native === target ? amount : convertAmount(rates, amount, native, target, on);

    for (const op of opsForAccount(data, accountId)) {
      if (op.op_date > asOf) continue;
      const a = agg(op.op_date.slice(0, 7));
      // Legacy/migrated rows can carry an empty amount — same guard as ledger.parseOpDecimal.
      const amount = cx(op.amount === null || op.amount === "" ? ZERO : pyDecimal(op.amount), op.op_date);
      switch (op.type) {
        case "deposit":
          a.deposits = pyAdd(a.deposits, pyAbs(amount));
          break;
        case "withdrawal":
          a.withdrawals = pyAdd(a.withdrawals, pyAbs(amount));
          break;
        case "dividend":
          a.dividends = pyAdd(a.dividends, pyAbs(amount));
          break;
        case "fee":
          a.fees = pyAdd(a.fees, pyAbs(amount));
          break;
        case "tax":
          a.taxes = pyAdd(a.taxes, pyAbs(amount));
          break;
        case "buy":
          a.buys = pyAdd(a.buys, pyAbs(amount));
          a.trades += 1;
          break;
        case "sell":
          a.sells = pyAdd(a.sells, pyAbs(amount));
          a.trades += 1;
          break;
        default:
          break;
      }
    }
    for (const trade of buildRealized(data, accountId, asOf, { currency: target })) {
      const a = agg(trade.op_date.slice(0, 7));
      a.realized = pyAdd(a.realized, pyDecimal(trade.realized));
    }
  }

  // Month-end value: carry the latest history point forward across months.
  const points = buildValueHistory(data, accountIds, reporting, asOf);
  const months = [...new Set([...byMonth.keys(), ...points.map((p) => p.date.slice(0, 7))])].sort();
  const rows: ReportRow[] = [];
  let cursor = 0;
  let carry = ZERO;
  let prevEnd = ZERO;
  for (const month of months) {
    while (cursor < points.length && points[cursor]!.date.slice(0, 7) <= month) {
      carry = pyDecimal(points[cursor]!.value);
      cursor += 1;
    }
    const a = byMonth.get(month);
    rows.push({
      period: month,
      value_start: pyStr(prevEnd),
      value_end: pyStr(carry),
      change: pyStr(pySub(carry, prevEnd)),
      realized: a === undefined ? "0" : pyStr(a.realized),
      dividends: a === undefined ? "0" : pyStr(a.dividends),
      taxes: a === undefined ? "0" : pyStr(a.taxes),
      fees: a === undefined ? "0" : pyStr(a.fees),
      buys: a === undefined ? "0" : pyStr(a.buys),
      sells: a === undefined ? "0" : pyStr(a.sells),
      trades: a?.trades ?? 0,
      deposits: a === undefined ? "0" : pyStr(a.deposits),
      withdrawals: a === undefined ? "0" : pyStr(a.withdrawals),
    });
    prevEnd = carry;
  }
  return rows;
}

/** Trailing-window cutoff for "YYYY-MM": keeps months >= cutoff. */
function minusMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y! * 12 + m! - 1 - n;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/**
 * Period filter on month rows: "1y"/"3y" keep the trailing 12/36 months
 * including the asOf month; "ytd" keeps the asOf calendar year.
 */
export function filterReportRows(rows: readonly ReportRow[], period: ReportPeriod, asOf: string): ReportRow[] {
  if (period === "all") return [...rows];
  const ym = asOf.slice(0, 7);
  const cutoff =
    period === "1y" ? minusMonths(ym, 11)
    : period === "3y" ? minusMonths(ym, 35)
    : `${ym.slice(0, 4)}-01`;
  return rows.filter((r) => r.period >= cutoff);
}

function groupKey(month: string, group: ReportGroup): string {
  if (group === "year") return month.slice(0, 4);
  if (group === "quarter") {
    const q = Math.ceil(Number(month.slice(5, 7)) / 3);
    return `${month.slice(0, 4)}-Q${q}`;
  }
  return month;
}

const SUM_FIELDS = [
  "change", "realized", "dividends", "taxes", "fees", "buys", "sells", "deposits", "withdrawals",
] as const;

/**
 * Merge consecutive month rows into quarter/year buckets. value_start comes
 * from the first month, value_end from the last; flows are summed.
 */
export function groupReportRows(rows: readonly ReportRow[], group: ReportGroup): ReportRow[] {
  if (group === "month") return [...rows];
  const out: ReportRow[] = [];
  let bucket: ReportRow | null = null;
  for (const r of rows) {
    const key = groupKey(r.period, group);
    if (bucket === null || bucket.period !== key) {
      bucket = { ...r, period: key };
      out.push(bucket);
      continue;
    }
    for (const f of SUM_FIELDS) bucket[f] = pyStr(pyAdd(pyDecimal(bucket[f]), pyDecimal(r[f])));
    bucket.trades += r.trades;
    bucket.value_end = r.value_end;
  }
  return out;
}

const CSV_HEADER =
  "period;value_start;value_end;change;realized;dividends;taxes;fees;buys;sells;trades;deposits;withdrawals";

/** Serialize already filtered/grouped rows — mirrors the on-screen table. */
export function reportRowsToCsv(rows: readonly ReportRow[]): string {
  const lines = [CSV_HEADER];
  for (const r of rows) {
    lines.push(
      [
        r.period,
        formatExportAmount(r.value_start),
        formatExportAmount(r.value_end),
        formatExportAmount(r.change),
        formatExportAmount(r.realized),
        formatExportAmount(r.dividends),
        formatExportAmount(r.taxes),
        formatExportAmount(r.fees),
        formatExportAmount(r.buys),
        formatExportAmount(r.sells),
        String(r.trades),
        formatExportAmount(r.deposits),
        formatExportAmount(r.withdrawals),
      ].join(";"),
    );
  }
  return `\uFEFF${lines.join("\n")}`;
}

/** ASCII download filename per grouping. */
export function reportFilename(group: ReportGroup): string {
  return group === "year" ? "yearly_report.csv" : group === "quarter" ? "quarterly_report.csv" : "monthly_report.csv";
}