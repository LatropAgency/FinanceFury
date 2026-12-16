/**
 * Port of backend/app/services/portfolio.py — broker read models.
 *
 * Pure functions over ReadData (see ./readData.ts). Money-as-string: DTO
 * amount fields are decimal STRINGS (Pydantic v2 serializes Decimal as
 * string); dates are ISO strings; xirr is a float (Python uses doubles).
 *
 * Client-side differences (locked decisions):
 * - No remote CBR fetch: `_cx` converts via locally cached fx_rates only
 *   (manual rows + migrated "cbr" history) — see ./fx.ts.
 * - Prices are cache-only lookups; on-demand MOEX/OKX fetching is P5.
 */
import type { FxRateRecord, OperationRecord } from "../db/records";
import {
  type PyDecimal,
  pyDecimal,
  pyAdd,
  pySub,
  pyMul,
  pyDiv,
  pyNeg,
  pyCmp,
  pyStr,
} from "./decimal";
import { replay, lotAverage, remainingCost, type LedgerState } from "./ledger";
import { xirr, type XirrFlow } from "./xirr";
import { convertAmount } from "./fx";
import {
  type ReadData,
  opsForAccount,
  accountCurrency,
  tickerMap,
  priceAsOf,
  distinctOpDates,
  earliestOpDate,
} from "./readData";

const ZERO: PyDecimal = pyDecimal("0");

/** Python `cbr=None` → identity conversion. */
export type TickerResolver = (op: OperationRecord) => string | null;

export interface PositionOut {
  ticker: string;
  name: string | null;
  short_name: string | null;
  lat_name: string | null;
  type_name: string | null;
  isin: string | null;
  sector: string | null;
  quantity: string;
  average_price: string;
  cost: string;
  price: string | null;
  price_date: string | null;
  market_value: string | null;
  unrealized: string | null;
  weight: string | null;
  realized: string;
  dividends: string;
  missing_price: boolean;
}

export interface BrokerSummaryOut {
  account_id: string;
  as_of: string;
  currency: string;
  cash: string;
  market_value: string;
  equity: string;
  deposits: string;
  withdrawals: string;
  dividends: string;
  fees: string;
  taxes: string;
  realized: string;
  unrealized: string;
  remaining_cost: string;
  identity: string;
  xirr: number | null;
  missing_prices: string[];
}

export interface IncomeItemOut {
  key: string;
  dividends: string;
  fees: string;
  realized: string;
}

export interface RealizedTradeOut {
  op_date: string;
  ticker: string;
  quantity: string;
  price: string;
  amount: string;
  avg_cost: string;
  realized: string;
}

export interface HistoryPointOut {
  date: string;
  cash: string;
  market_value: string;
  equity: string;
  remaining_cost: string;
  deposits: string;
  withdrawals: string;
  net_deposits: string;
  dividends: string;
  fees: string;
  realized: string;
  unrealized: string;
}

// ---------------------------------------------------------------------------
// helpers (mirror backend/app/services/portfolio.py private functions)
// ---------------------------------------------------------------------------

function iterDays(dateFrom: string, dateTo: string): string[] {
  if (dateTo < dateFrom) {
    return [];
  }
  const days: string[] = [];
  const cursor = new Date(`${dateFrom}T00:00:00Z`);
  const end = new Date(`${dateTo}T00:00:00Z`);
  while (cursor.getTime() <= end.getTime()) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Python `_in_scope`. */
function inScope(opDate: string, asOf: string, year: number | null): boolean {
  if (opDate > asOf) {
    return false;
  }
  return year === null || Number(opDate.slice(0, 4)) === year;
}

/** Python `_cx`: identity when no provider or same currency. */
function cx(
  rates: readonly FxRateRecord[] | null,
  amount: PyDecimal,
  native: string,
  reporting: string,
  on: string,
): PyDecimal {
  if (rates === null || native.toUpperCase() === reporting.toUpperCase()) {
    return amount;
  }
  return convertAmount(rates, amount, native, reporting, on);
}

/** Build the resolver Python gets from `op.instrument` joins. */
export function makeTickerResolver(data: ReadData): TickerResolver {
  const byId = new Map(data.instruments.map((i) => [i.id, i.ticker]));
  return (op) => (op.instrument_id === null ? null : byId.get(op.instrument_id) ?? null);
}

/** Python `_sum_ops_converted`. */
function sumOpsConverted(
  rates: readonly FxRateRecord[] | null,
  ops: readonly OperationRecord[],
  types: ReadonlySet<string>,
  native: string,
  reporting: string,
  asOf: string,
  year: number | null = null,
): PyDecimal {
  let total = ZERO;
  for (const op of ops) {
    if (!types.has(op.type)) {
      continue;
    }
    if (!inScope(op.op_date, asOf, year)) {
      continue;
    }
    total = pyAdd(total, cx(rates, pyDecimal(op.amount), native, reporting, op.op_date));
  }
  return total;
}

/** Python `_sum_realized_converted`. */
function sumRealizedConverted(
  rates: readonly FxRateRecord[] | null,
  state: LedgerState,
  native: string,
  reporting: string,
  asOf: string,
  year: number | null = null,
): PyDecimal {
  let total = ZERO;
  for (const trade of state.realized_trades) {
    if (!inScope(trade.op_date, asOf, year)) {
      continue;
    }
    total = pyAdd(total, cx(rates, trade.realized, native, reporting, trade.op_date));
  }
  return total;
}

/** Python `_dividends_by_ticker_converted` (instrument resolved via resolver). */
function dividendsByTickerConverted(
  rates: readonly FxRateRecord[] | null,
  ops: readonly OperationRecord[],
  tickerOf: TickerResolver,
  native: string,
  reporting: string,
  asOf: string,
  year: number | null = null,
): Map<string, PyDecimal> {
  const dividends = new Map<string, PyDecimal>();
  for (const op of ops) {
    if (!inScope(op.op_date, asOf, year)) {
      continue;
    }
    if (op.type !== "dividend") {
      continue;
    }
    const ticker = tickerOf(op);
    if (ticker === null) {
      continue;
    }
    dividends.set(
      ticker,
      pyAdd(
        dividends.get(ticker) ?? ZERO,
        cx(rates, pyDecimal(op.amount), native, reporting, op.op_date),
      ),
    );
  }
  return dividends;
}

/** Python `_realized_by_ticker_converted`. */
function realizedByTickerConverted(
  rates: readonly FxRateRecord[] | null,
  state: LedgerState,
  native: string,
  reporting: string,
  asOf: string,
  year: number | null = null,
): Map<string, PyDecimal> {
  const realized = new Map<string, PyDecimal>();
  for (const trade of state.realized_trades) {
    if (!inScope(trade.op_date, asOf, year)) {
      continue;
    }
    realized.set(
      trade.ticker,
      pyAdd(
        realized.get(trade.ticker) ?? ZERO,
        cx(rates, trade.realized, native, reporting, trade.op_date),
      ),
    );
  }
  return realized;
}

/** Python `_dated_net_deposits_by_day` — sort key (op_date, type, id). */
function datedNetDepositsByDay(
  rates: readonly FxRateRecord[] | null,
  ops: readonly OperationRecord[],
  native: string,
  reporting: string,
): Map<string, PyDecimal> {
  let running = ZERO;
  const byDay = new Map<string, PyDecimal>();
  const sorted = [...ops].sort((a, b) => {
    if (a.op_date !== b.op_date) {
      return a.op_date < b.op_date ? -1 : 1;
    }
    if (a.type !== b.type) {
      return a.type < b.type ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  for (const op of sorted) {
    if (op.type === "deposit") {
      running = pyAdd(running, cx(rates, pyDecimal(op.amount), native, reporting, op.op_date));
      byDay.set(op.op_date, running);
    } else if (op.type === "withdrawal") {
      running = pySub(running, cx(rates, pyDecimal(op.amount), native, reporting, op.op_date));
      byDay.set(op.op_date, running);
    }
  }
  return byDay;
}

/** Python `_forward_fill_amount`. */
function forwardFillAmount(byDay: Map<string, PyDecimal>, day: string): PyDecimal {
  if (byDay.size === 0) {
    return ZERO;
  }
  const direct = byDay.get(day);
  if (direct !== undefined) {
    return direct;
  }
  let best: string | null = null;
  for (const d of byDay.keys()) {
    if (d <= day && (best === null || d > best)) {
      best = d;
    }
  }
  return best === null ? ZERO : byDay.get(best)!;
}

/** Python resolve_history_dates. */
export function resolveHistoryDates(
  data: ReadData,
  accountId: string,
  opts: { dateFrom?: string; dateTo?: string; dates?: readonly string[]; today?: string } = {},
): string[] {
  if (opts.dates && opts.dates.length > 0) {
    const filtered = opts.dates.filter(
      (d) =>
        (opts.dateFrom === undefined || d >= opts.dateFrom) &&
        (opts.dateTo === undefined || d <= opts.dateTo),
    );
    return [...new Set(filtered)].sort();
  }
  const opDates = distinctOpDates(data, accountId);
  if (opDates.length === 0) {
    return [];
  }
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const start = opts.dateFrom ?? opDates[0];
  let end = opts.dateTo;
  if (end === undefined) {
    end = opDates[opDates.length - 1] > today ? opDates[opDates.length - 1] : today;
  }
  if (end < start) {
    return [];
  }
  return iterDays(start, end);
}

/** Python operation_years: as-of year down to first-op year, inclusive. */
export function operationYears(data: ReadData, accountId: string, asOf: string): number[] {
  const first = earliestOpDate(data, accountId);
  if (first === null || first > asOf) {
    return [];
  }
  const years: number[] = [];
  for (let y = Number(asOf.slice(0, 4)); y >= Number(first.slice(0, 4)); y -= 1) {
    years.push(y);
  }
  return years;
}

// ---------------------------------------------------------------------------
// build_positions
// ---------------------------------------------------------------------------

export function buildPositions(
  data: ReadData,
  accountId: string,
  asOf: string,
  opts: { currency?: string; showSold?: boolean } = {},
): PositionOut[] {
  const native = accountCurrency(data, accountId);
  const reporting = (opts.currency ?? native).toUpperCase();
  const needsFx = reporting !== native;
  const rates = needsFx ? data.fxRates : null;

  const ops = opsForAccount(data, accountId);
  const instruments = tickerMap(data);
  const tickerOf = makeTickerResolver(data);
  const state = replay(ops, tickerOf, asOf);

  let mvTotal = ZERO;
  const dividendsByTicker = dividendsByTickerConverted(rates, ops, tickerOf, native, reporting, asOf);
  const realizedByTicker = realizedByTickerConverted(rates, state, native, reporting, asOf);

  interface Provisional {
    ticker: string;
    name: string | null;
    short_name: string | null;
    lat_name: string | null;
    type_name: string | null;
    isin: string | null;
    sector: string | null;
    quantity: PyDecimal;
    average_price: PyDecimal;
    cost: PyDecimal;
    price: PyDecimal | null;
    price_date: string | null;
    market_value: PyDecimal | null;
    unrealized: PyDecimal | null;
    realized: PyDecimal;
    dividends: PyDecimal;
    missing_price: boolean;
  }

  const provisional: Provisional[] = [];
  for (const [ticker, lot] of state.positions) {
    if (!opts.showSold && lot.quantity.v.isZero()) {
      continue;
    }
    const inst = instruments.get(ticker) ?? null;
    const priceRow = inst ? priceAsOf(data, inst.id, asOf) : null;
    let price: PyDecimal | null = priceRow ? pyDecimal(priceRow.price) : null;
    let mv: PyDecimal | null = price !== null ? pyMul(price, lot.quantity) : null;
    let cost = lot.cost;
    if (needsFx) {
      cost = cx(rates, cost, native, reporting, asOf);
      if (price !== null) {
        price = cx(rates, price, native, reporting, asOf);
      }
      if (mv !== null) {
        mv = cx(rates, mv, native, reporting, asOf);
      }
    }
    if (mv !== null) {
      mvTotal = pyAdd(mvTotal, mv);
    }
    provisional.push({
      ticker,
      name: inst ? inst.short_name || inst.name : null,
      short_name: inst ? inst.short_name : null,
      lat_name: inst ? inst.lat_name : null,
      type_name: inst ? inst.type_name : null,
      isin: inst ? inst.isin : null,
      sector: inst ? inst.sector : null,
      quantity: lot.quantity,
      average_price: needsFx
        ? cx(rates, lotAverage(lot), native, reporting, asOf)
        : lotAverage(lot),
      cost,
      price,
      price_date: priceRow ? priceRow.date : null,
      market_value: mv,
      unrealized: mv !== null ? pySub(mv, cost) : null,
      realized: realizedByTicker.get(ticker) ?? ZERO,
      dividends: dividendsByTicker.get(ticker) ?? ZERO,
      missing_price: price === null,
    });
  }

  const rows: PositionOut[] = [];
  for (const item of provisional) {
    let weight: PyDecimal | null = null;
    if (item.market_value !== null && !mvTotal.v.isZero()) {
      weight = pyDiv(item.market_value, mvTotal);
    }
    rows.push({
      ticker: item.ticker,
      name: item.name,
      short_name: item.short_name,
      lat_name: item.lat_name,
      type_name: item.type_name,
      isin: item.isin,
      sector: item.sector,
      quantity: pyStr(item.quantity),
      average_price: pyStr(item.average_price),
      cost: pyStr(item.cost),
      price: item.price === null ? null : pyStr(item.price),
      price_date: item.price_date,
      market_value: item.market_value === null ? null : pyStr(item.market_value),
      unrealized: item.unrealized === null ? null : pyStr(item.unrealized),
      weight: weight === null ? null : pyStr(weight),
      realized: pyStr(item.realized),
      dividends: pyStr(item.dividends),
      missing_price: item.missing_price,
    });
  }
  // Python: sort(key=market_value or ZERO, reverse=True) — stable.
  rows.sort((a, b) => {
    const va = a.market_value === null ? ZERO : pyDecimal(a.market_value);
    const vb = b.market_value === null ? ZERO : pyDecimal(b.market_value);
    return pyCmp(vb, va);
  });
  return rows;
}

// ---------------------------------------------------------------------------
// build_summary
// ---------------------------------------------------------------------------

export function buildSummary(
  data: ReadData,
  accountId: string,
  asOf: string,
  currency: string = "RUB",
): BrokerSummaryOut {
  const native = accountCurrency(data, accountId);
  const reporting = currency.toUpperCase();
  const needsFx = reporting !== native;
  const rates = needsFx ? data.fxRates : null;

  const ops = opsForAccount(data, accountId);
  const tickerOf = makeTickerResolver(data);
  const state = replay(ops, tickerOf, asOf);

  const nativePositions = buildPositions(data, accountId, asOf);
  let nativeMarketValue = ZERO;
  for (const p of nativePositions) {
    nativeMarketValue = pyAdd(nativeMarketValue, p.market_value === null ? ZERO : pyDecimal(p.market_value));
  }
  let nativeUnrealized = ZERO;
  for (const p of nativePositions) {
    if (p.unrealized !== null) {
      nativeUnrealized = pyAdd(nativeUnrealized, pyDecimal(p.unrealized));
    }
  }
  const nativeEquity = pyAdd(nativeMarketValue, state.cash);
  // Left-to-right chain mirrors Python: equity - (deposits-withdrawals)
  // - dividends - (-fees) - (-taxes) - realized - unrealized.
  const nativeIdentity = pySub(
    pySub(
      pySub(
        pySub(
          pySub(pySub(nativeEquity, pySub(state.deposits, state.withdrawals)), state.dividends),
          pyNeg(state.fees),
        ),
        pyNeg(state.taxes),
      ),
      state.realized,
    ),
    nativeUnrealized,
  );

  const positions = needsFx
    ? buildPositions(data, accountId, asOf, { currency: reporting })
    : nativePositions;
  let marketValue = ZERO;
  for (const p of positions) {
    marketValue = pyAdd(marketValue, p.market_value === null ? ZERO : pyDecimal(p.market_value));
  }
  let unrealized = ZERO;
  for (const p of positions) {
    if (p.unrealized !== null) {
      unrealized = pyAdd(unrealized, pyDecimal(p.unrealized));
    }
  }

  const cash = cx(rates, state.cash, native, reporting, asOf);
  const equity = pyAdd(marketValue, cash);
  const remaining = cx(rates, remainingCost(state), native, reporting, asOf);

  const deposits = sumOpsConverted(rates, ops, new Set(["deposit"]), native, reporting, asOf);
  const withdrawals = sumOpsConverted(rates, ops, new Set(["withdrawal"]), native, reporting, asOf);
  const dividends = sumOpsConverted(rates, ops, new Set(["dividend"]), native, reporting, asOf);
  const feesPaid = sumOpsConverted(rates, ops, new Set(["fee"]), native, reporting, asOf);
  const cashTaxes = sumOpsConverted(rates, ops, new Set(["tax"]), native, reporting, asOf);

  // Dividend withholding sits on dividend ops; keep parity with native sign.
  let dividendTax = ZERO;
  for (const op of ops) {
    if (!inScope(op.op_date, asOf, null)) {
      continue;
    }
    if (op.type === "dividend" && op.tax !== null) {
      dividendTax = pyAdd(dividendTax, cx(rates, pyDecimal(op.tax), native, reporting, op.op_date));
    }
  }

  const feesSigned = pyNeg(feesPaid);
  const taxesPaidSigned = pyNeg(pyAdd(cashTaxes, dividendTax));
  const realized = sumRealizedConverted(rates, state, native, reporting, asOf);
  const identity = cx(rates, nativeIdentity, native, reporting, asOf);

  // deposit_flows are investor-perspective signed (deposits negative).
  const flows: XirrFlow[] = [];
  for (const flow of state.deposit_flows) {
    if (flow.date <= asOf) {
      flows.push({
        date: flow.date,
        amount: Number(pyStr(cx(rates, flow.amount, native, reporting, flow.date))),
      });
    }
  }
  if (!equity.v.isZero() || flows.length > 0) {
    flows.push({ date: asOf, amount: Number(pyStr(equity)) });
  }
  const rate = xirr(flows);

  return {
    account_id: accountId,
    as_of: asOf,
    currency: reporting,
    cash: pyStr(cash),
    market_value: pyStr(marketValue),
    equity: pyStr(equity),
    deposits: pyStr(deposits),
    withdrawals: pyStr(withdrawals),
    dividends: pyStr(dividends),
    fees: pyStr(feesSigned),
    taxes: pyStr(taxesPaidSigned),
    realized: pyStr(realized),
    unrealized: pyStr(unrealized),
    remaining_cost: pyStr(remaining),
    identity: pyStr(identity),
    xirr: rate,
    missing_prices: positions.filter((p) => p.missing_price).map((p) => p.ticker),
  };
}

// ---------------------------------------------------------------------------
// build_income
// ---------------------------------------------------------------------------

function incomeByPeriod(
  rates: readonly FxRateRecord[] | null,
  ops: readonly OperationRecord[],
  state: LedgerState,
  asOf: string,
  keyFmt: "month" | "year",
  native: string,
  reporting: string,
  year: number | null = null,
): IncomeItemOut[] {
  interface Bucket {
    dividends: PyDecimal;
    fees: PyDecimal;
    realized: PyDecimal;
  }
  const buckets = new Map<string, Bucket>();
  const sorted = [...ops].sort((a, b) => (a.op_date < b.op_date ? -1 : a.op_date > b.op_date ? 1 : 0));
  for (const op of sorted) {
    if (!inScope(op.op_date, asOf, year)) {
      continue;
    }
    const key = keyFmt === "month" ? op.op_date.slice(0, 7) : op.op_date.slice(0, 4);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { dividends: ZERO, fees: ZERO, realized: ZERO };
      buckets.set(key, bucket);
    }
    if (op.type === "dividend") {
      bucket.dividends = pyAdd(bucket.dividends, cx(rates, pyDecimal(op.amount), native, reporting, op.op_date));
    } else if (op.type === "fee" || op.type === "tax") {
      bucket.fees = pyAdd(bucket.fees, cx(rates, pyDecimal(op.amount), native, reporting, op.op_date));
    }
  }
  for (const trade of state.realized_trades) {
    if (!inScope(trade.op_date, asOf, year)) {
      continue;
    }
    const key = keyFmt === "month" ? trade.op_date.slice(0, 7) : trade.op_date.slice(0, 4);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { dividends: ZERO, fees: ZERO, realized: ZERO };
      buckets.set(key, bucket);
    }
    bucket.realized = pyAdd(bucket.realized, cx(rates, trade.realized, native, reporting, trade.op_date));
  }
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, bucket]) => ({
      key,
      dividends: pyStr(bucket.dividends),
      fees: pyStr(pyNeg(bucket.fees)),
      realized: pyStr(bucket.realized),
    }));
}

function incomeByTicker(
  rates: readonly FxRateRecord[] | null,
  ops: readonly OperationRecord[],
  state: LedgerState,
  asOf: string,
  tickerOf: TickerResolver,
  native: string,
  reporting: string,
  year: number | null = null,
): IncomeItemOut[] {
  const dividends = dividendsByTickerConverted(rates, ops, tickerOf, native, reporting, asOf, year);
  const realized = realizedByTickerConverted(rates, state, native, reporting, asOf, year);
  const fees = sumOpsConverted(rates, ops, new Set(["fee", "tax"]), native, reporting, asOf, year);
  const tickers = [...new Set([...dividends.keys(), ...realized.keys()])].sort();
  const rows: IncomeItemOut[] = tickers.map((ticker) => ({
    key: ticker,
    dividends: pyStr(dividends.get(ticker) ?? ZERO),
    fees: pyStr(ZERO),
    realized: pyStr(realized.get(ticker) ?? ZERO),
  }));
  if (!fees.v.isZero()) {
    rows.push({ key: "_fees", dividends: pyStr(ZERO), fees: pyStr(pyNeg(fees)), realized: pyStr(ZERO) });
  }
  return rows;
}

export function buildIncome(
  data: ReadData,
  accountId: string,
  asOf: string,
  opts: { group?: "ticker" | "month" | "year"; year?: number | null; currency?: string } = {},
): IncomeItemOut[] {
  const native = accountCurrency(data, accountId);
  const reporting = (opts.currency ?? native).toUpperCase();
  const needsFx = reporting !== native;
  const rates = needsFx ? data.fxRates : null;

  const ops = opsForAccount(data, accountId);
  const tickerOf = makeTickerResolver(data);
  const state = replay(ops, tickerOf, asOf);
  const group = opts.group ?? "ticker";
  if (group === "month") {
    return incomeByPeriod(rates, ops, state, asOf, "month", native, reporting, opts.year ?? null);
  }
  if (group === "year") {
    return incomeByPeriod(rates, ops, state, asOf, "year", native, reporting, opts.year ?? null);
  }
  return incomeByTicker(rates, ops, state, asOf, tickerOf, native, reporting, opts.year ?? null);
}

// ---------------------------------------------------------------------------
// build_realized
// ---------------------------------------------------------------------------

export function buildRealized(
  data: ReadData,
  accountId: string,
  asOf: string,
  opts: { year?: number | null; currency?: string } = {},
): RealizedTradeOut[] {
  const native = accountCurrency(data, accountId);
  const reporting = (opts.currency ?? native).toUpperCase();
  const needsFx = reporting !== native;
  const rates = needsFx ? data.fxRates : null;

  const ops = opsForAccount(data, accountId);
  const tickerOf = makeTickerResolver(data);
  const state = replay(ops, tickerOf, asOf);
  return state.realized_trades
    .filter((t) => inScope(t.op_date, asOf, opts.year ?? null))
    .map((t) => ({
      op_date: t.op_date,
      ticker: t.ticker,
      quantity: pyStr(t.quantity),
      price: pyStr(cx(rates, t.price, native, reporting, t.op_date)),
      amount: pyStr(cx(rates, t.amount, native, reporting, t.op_date)),
      avg_cost: pyStr(cx(rates, t.avg_cost, native, reporting, t.op_date)),
      realized: pyStr(cx(rates, t.realized, native, reporting, t.op_date)),
    }));
}

// ---------------------------------------------------------------------------
// build_history
// ---------------------------------------------------------------------------

interface NativeSnap {
  cash: PyDecimal;
  remainingCost: PyDecimal;
}

export function buildHistory(
  data: ReadData,
  accountId: string,
  dates: readonly string[],
  opts: { currency?: string } = {},
): HistoryPointOut[] {
  if (dates.length === 0) {
    return [];
  }
  const native = accountCurrency(data, accountId);
  const reporting = (opts.currency ?? native).toUpperCase();
  const needsFx = reporting !== native;
  const rates = needsFx ? data.fxRates : null;

  const ops = opsForAccount(data, accountId);
  const tickerOf = makeTickerResolver(data);
  const opDays = new Set(ops.map((op) => op.op_date));
  const netByDay = datedNetDepositsByDay(rates, ops, native, reporting);

  const snapshot = (asOf: string): [NativeSnap, HistoryPointOut] => {
    const state = replay(ops, tickerOf, asOf);
    const nativeSnap: NativeSnap = { cash: state.cash, remainingCost: remainingCost(state) };
    if (!needsFx) {
      return [
        nativeSnap,
        {
          date: asOf,
          cash: pyStr(state.cash),
          market_value: pyStr(ZERO),
          equity: pyStr(ZERO),
          remaining_cost: pyStr(nativeSnap.remainingCost),
          deposits: pyStr(state.deposits),
          withdrawals: pyStr(state.withdrawals),
          net_deposits: pyStr(pySub(state.deposits, state.withdrawals)),
          dividends: pyStr(state.dividends),
          fees: pyStr(pyNeg(pyAdd(state.fees, state.taxes))),
          realized: pyStr(state.realized),
          unrealized: pyStr(ZERO),
        },
      ];
    }
    return [
      nativeSnap,
      {
        date: asOf,
        cash: pyStr(cx(rates, state.cash, native, reporting, asOf)),
        market_value: pyStr(ZERO),
        equity: pyStr(ZERO),
        remaining_cost: pyStr(cx(rates, nativeSnap.remainingCost, native, reporting, asOf)),
        deposits: pyStr(sumOpsConverted(rates, ops, new Set(["deposit"]), native, reporting, asOf)),
        withdrawals: pyStr(sumOpsConverted(rates, ops, new Set(["withdrawal"]), native, reporting, asOf)),
        net_deposits: pyStr(forwardFillAmount(netByDay, asOf)),
        dividends: pyStr(sumOpsConverted(rates, ops, new Set(["dividend"]), native, reporting, asOf)),
        fees: pyStr(pyNeg(sumOpsConverted(rates, ops, new Set(["fee", "tax"]), native, reporting, asOf))),
        realized: pyStr(sumRealizedConverted(rates, state, native, reporting, asOf)),
        unrealized: pyStr(ZERO),
      },
    ];
  };

  // Replay on first day, last day, and every day with operations; forward-fill the rest.
  const changeDays = new Set<string>([dates[0], dates[dates.length - 1]]);
  for (const d of dates) {
    if (opDays.has(d)) {
      changeDays.add(d);
    }
  }
  const cached = new Map<string, [NativeSnap, HistoryPointOut]>();
  for (const d of [...changeDays].sort()) {
    cached.set(d, snapshot(d));
  }

  const points: HistoryPointOut[] = [];
  let last: [NativeSnap, HistoryPointOut] = cached.get(dates[0])!;
  for (const d of dates) {
    const hit = cached.get(d);
    if (hit) {
      last = hit;
      points.push(hit[1]);
      continue;
    }
    if (needsFx) {
      points.push({
        ...last[1],
        date: d,
        cash: pyStr(cx(rates, last[0].cash, native, reporting, d)),
        remaining_cost: pyStr(cx(rates, last[0].remainingCost, native, reporting, d)),
        net_deposits: pyStr(forwardFillAmount(netByDay, d)),
      });
    } else {
      points.push({ ...last[1], date: d });
    }
  }
  return points;
}
