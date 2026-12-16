import axios from "axios";

import { formatDecimal } from "../utils/decimal";

export const api = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
});

export type AccountKind =
  | "broker"
  | "bank"
  | "cash"
  | "crypto"
  | "steam"
  | "receivable"
  | "payable"
  | "other";

export type OperationType =
  | "buy"
  | "sell"
  | "deposit"
  | "withdrawal"
  | "dividend"
  | "fee"
  | "tax"
  | "split"
  | "spinoff"
  | "merge";

export type Account = {
  id: string;
  name: string;
  kind: AccountKind;
  currency: string;
  include_in_capital: boolean;
  haircut_pct: string;
  note: string | null;
  formula: string | null;
  parent_id: string | null;
  parent_name: string | null;
  created_at: string;
  operation_count: number;
  balance_count: number;
  child_count: number;
  is_group: boolean;
  can_delete: boolean;
  components_as_of: string | null;
  amount_native: string | null;
  amount_reporting: string | null;
};

export type Instrument = {
  id: string;
  ticker: string;
  name: string | null;
  short_name: string | null;
  lat_name: string | null;
  issue_name: string | null;
  isin: string | null;
  reg_number: string | null;
  type_name: string | null;
  sec_type: string | null;
  face_value: string | null;
  list_level: number | null;
  mic: string | null;
  sector: string | null;
  currency: string;
  aliases: Array<string> | null;
  moex_updated_at: string | null;
};

export type Operation = {
  id: string;
  account_id: string;
  op_date: string;
  op_time: string | null;
  seq: number;
  type: OperationType;
  instrument_id: string | null;
  ticker: string | null;
  quantity: string | null;
  price: string | null;
  amount: string;
  currency: string;
  dividend_gross: string | null;
  tax: string | null;
  comment: string | null;
  source: string;
  import_batch_id: string | null;
  import_filename: string | null;
  fx_rate: string | null;
};

export type OperationList = {
  items: Array<Operation>;
  meta: { total: number; page: number; page_size: number };
};

export type Position = {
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
};

export type BrokerSummary = {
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
  missing_prices: Array<string>;
};

export type CapitalSummary = {
  as_of: string;
  currency: string;
  total: string;
  components: Array<{
    account_id: string;
    name: string;
    kind: AccountKind;
    currency: string;
    amount_native: string;
    amount_reporting: string;
    haircut_pct: string;
    parent_id: string | null;
    parent_name: string | null;
  }>;
  by_kind: Record<string, string>;
};

export type CapitalHistoryPoint = {
  date: string;
  total: string;
  by_kind: Record<string, string>;
};

export type BrokerHistoryPoint = {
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
};

export type ImportBatch = {
  id: string;
  account_id: string | null;
  filename: string;
  created_at: string;
  rows_total: number;
  rows_inserted: number;
  rows_skipped: number;
  rows_failed: number;
  errors: Array<{ row: number; error: string }> | null;
  reverted_at: string | null;
  linked_operations: number;
};

export type Price = {
  id: string;
  instrument_id: string;
  ticker: string | null;
  date: string;
  price: string;
  source: string;
};

export type PriceTickerSummary = {
  instrument_id: string;
  ticker: string;
  name: string | null;
  points: number;
  first_date: string;
  last_date: string;
  last_price: string;
  last_source: string;
};

export type FxRate = {
  id: string;
  currency: string;
  date: string;
  rub_per_unit: string;
  source: string;
};

export type FxCurrencySummary = {
  currency: string;
  points: number;
  first_date: string;
  last_date: string;
  last_rate: string;
  last_source: string;
};

export type JobStatus = {
  name: string;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  message: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  progress_current?: number | null;
  progress_total?: number | null;
  progress_pct?: number | null;
};

export type JobsStatus = {
  jobs: Array<JobStatus>;
  scheduler_enabled: boolean;
  backfill_on_startup: boolean;
  backfill_interval_hours: number;
};

export type Balance = {
  id: string;
  account_id: string;
  date: string;
  amount: string;
};

export type IncomeItem = {
  key: string;
  dividends: string;
  fees: string;
  realized: string;
};

export type RealizedTrade = {
  op_date: string;
  ticker: string;
  quantity: string;
  price: string;
  amount: string;
  avg_cost: string;
  realized: string;
};

export const formatMoney = formatDecimal;

/** Fixed-fraction money formatting (e.g. reporting totals). */
export const formatMoneyFixed = (value: string | number | null | undefined, digits = 2): string => {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  const num = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  if (Number.isNaN(num)) {
    return String(value);
  }
  return num.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

export const formatPct = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) {
    return "—";
  }
  return `${(num * 100).toFixed(1)}%`;
};

export const formatPieShare = (
  value: number | null | undefined,
  total: number,
  formatValue: (amount: number) => string = formatMoneyFixed,
): string => {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "—";
  }
  const pct = total > 0 ? (value / total) * 100 : 0;
  return `${formatValue(value)} (${pct.toFixed(1)}%)`;
};
