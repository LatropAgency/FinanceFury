/**
 * Storage record types — mirror the sync export payload shape (backend/app/api/sync.py
 * field whitelists) plus `import_batches`, which the export payload lacks.
 *
 * Money-as-string end-to-end: quantity/price/amount/haircut_pct/rub_per_unit/face_value
 * are decimal STRINGS (never float) so sums and dedup hashes stay exact.
 */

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

export type OperationSource = "manual" | "finam_csv";
export type FxSource = "cbr" | "manual";
export type PriceSource = "manual" | "moex" | "okx";

export interface AccountRecord {
  id: string;
  name: string;
  kind: AccountKind;
  currency: string;
  include_in_capital: boolean;
  haircut_pct: string;
  /** Broker commission %, decimal string ("0.015"); broker accounts only, null = unset. */
  commission_pct?: string | null;
  /** Dividend tax rate %, decimal string ("13"); broker accounts only, null = unset. */
  tax_pct?: string | null;
  note: string | null;
  formula: string | null;
  parent_id: string | null;
  created_at: string;
  local_updated_at: string;
}

export interface InstrumentRecord {
  id: string;
  ticker: string;
  /** Nullable in the backend model (Instrument.name: Mapped[str | None]). */
  name: string | null;
  short_name: string | null;
  lat_name: string | null;
  issue_name: string | null;
  isin: string | null;
  reg_number: string | null;
  type_name: string | null;
  sec_type: string | null;
  face_value: string | null;
  list_level: string | null;
  mic: string | null;
  sector: string | null;
  /** Manual country tag (local-only, P5 diversification): ISS does not expose
   *  country, so users fill it in on the asset page. Optional because backend
   *  DTOs and older local rows don't carry it. */
  country?: string | null;
  currency: string;
  aliases: string[];
  moex_updated_at: string | null;
  created_at: string;
  local_updated_at: string;
}

export interface OperationRecord {
  id: string;
  account_id: string;
  op_date: string; // YYYY-MM-DD
  op_time: string | null; // HH:MM:SS
  seq: number;
  type: OperationType;
  instrument_id: string | null;
  quantity: string | null;
  price: string | null;
  amount: string;
  currency: string;
  dividend_gross: string | null;
  tax: string | null;
  comment: string | null;
  source: OperationSource;
  source_hash: string | null;
  import_batch_id: string | null;
  created_at: string;
  local_updated_at: string;
}

export interface ImportBatchRecord {
  id: string;
  /** Nullable — real backend data contains batches with account_id NULL (ImportBatch.account_id is nullable). */
  account_id: string | null;
  filename: string;
  created_at: string;
  rows_total: number;
  rows_inserted: number;
  rows_skipped: number;
  rows_failed: number;
  errors: string[];
  reverted_at: string | null;
  local_updated_at: string;
}

export interface PriceRecord {
  id: string;
  instrument_id: string;
  date: string; // YYYY-MM-DD
  price: string;
  source: PriceSource;
  local_updated_at: string;
}

export interface FxRateRecord {
  id: string;
  currency: string;
  date: string; // YYYY-MM-DD
  rub_per_unit: string;
  source: FxSource;
  local_updated_at: string;
}

export interface BalanceSnapshotRecord {
  id: string;
  account_id: string;
  date: string; // YYYY-MM-DD
  amount: string;
  local_updated_at: string;
}

export type GoalType = "capital" | "dividends";

/** Savings goal (Phase 4). The backend has no goals table, so legacy migration
 * never produces them; Drive snapshots include them from SNAPSHOT_VERSION 2 on
 * (version-gated read — v1 snapshots carry no `goals` key and leave local rows
 * untouched on restore). */
export interface GoalRecord {
  id: string;
  name: string;
  /** "capital" = target net worth; "dividends" = target annual dividend income. */
  type: GoalType;
  /** Broker account the goal tracks — progress is measured against that
   * account's value and its dividend forecast. Rows created before the field
   * existed carry no value and read as total capital until edited (editor
   * requires the pick on every save). */
  account_id?: string;
  /** Target amount, decimal string in `currency`. */
  amount: string;
  /** Currency code of `amount`/`monthly_topup` (e.g. "RUB"). Rows created
   * before the field existed carry no value — read them as RUB. */
  currency?: string;
  target_date: string; // YYYY-MM-DD
  /** Monthly contribution feeding the "с пополнениями" scenario, decimal string ("0" = none). */
  monthly_topup: string;
  note: string | null;
  created_at: string;
  local_updated_at: string;
}

/** Snapshot envelope — SyncExportPayload shape plus import_batches, minus nothing
 * (prices/fx are included locally but excluded from Drive snapshots at the sync layer). */
export interface SnapshotPayload {
  version: number;
  updated_at: string;
  accounts: AccountRecord[];
  instruments: InstrumentRecord[];
  operations: OperationRecord[];
  import_batches: ImportBatchRecord[];
  prices: PriceRecord[];
  fx_rates: FxRateRecord[];
  balance_snapshots: BalanceSnapshotRecord[];
  /** Present from SNAPSHOT_VERSION 2; absent in v1 snapshots (restore then
   * leaves local goals untouched instead of wiping them with an empty set). */
  goals?: GoalRecord[];
}