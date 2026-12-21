/**
 * Migration mapping: legacy backend JSON (GET /api/sync/export + GET /api/imports)
 * → SnapshotPayload for Dexie.
 *
 * Pure module — no network, no DB. Normalizes backend serialization quirks:
 * - entity datetimes are `%Y-%m-%dT%H:%M:%S.%fZ` (naive treated as UTC); batch
 *   timestamps come via FastAPI/pydantic; the envelope `updated_at` carries a
 *   duplicated suffix (`...+00:00Z`, see backend sync.py `isoformat() + "Z"`).
 *   All normalized to millisecond-precision UTC ISO (`Date.toISOString()`).
 * - `local_updated_at` is NULL on every row → stamped with `nowIso` (client
 *   records require non-null strings; same convention as the integration module).
 * - `list_level` is JSON Integer → client stores `string | null`.
 * - `aliases` JSONB may be null → `[]`.
 * - batch `errors` are `{row, error}` dicts (or null) → `"row N: message"` strings.
 * - batch `account_id` may be NULL in real data → preserved (record type is nullable).
 * - money strings pass through verbatim (Numeric(20,8)/Numeric(8,4) → 8/4 decimals);
 *   `haircut_pct` "0.0000" is kept as-is (zero-aware quirk downstream, never `||`).
 */

import { formatImportErrors } from "../domain/finam";
import type {
  AccountRecord,
  BalanceSnapshotRecord,
  FxRateRecord,
  ImportBatchRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
  SnapshotPayload,
} from "../db/records";

export class MigrationMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationMappingError";
  }
}

/** Row shape of GET /api/sync/export collections (backend sync.py field whitelists). */
export interface BackendAccountJson {
  id: string;
  name: string;
  kind: AccountRecord["kind"];
  currency: string;
  include_in_capital: boolean;
  haircut_pct: string;
  note: string | null;
  formula: string | null;
  parent_id: string | null;
  created_at: string;
  local_updated_at: string | null;
}

export interface BackendInstrumentJson {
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
  /** JSON Integer in the backend export (client stores string). */
  list_level: number | null;
  mic: string | null;
  sector: string | null;
  currency: string;
  /** JSONB — may be null in real data. */
  aliases: string[] | null;
  moex_updated_at: string | null;
  created_at: string;
  local_updated_at: string | null;
}

export interface BackendOperationJson {
  id: string;
  account_id: string;
  op_date: string;
  op_time: string | null;
  seq: number;
  type: OperationRecord["type"];
  instrument_id: string | null;
  quantity: string | null;
  price: string | null;
  amount: string;
  currency: string;
  dividend_gross: string | null;
  tax: string | null;
  comment: string | null;
  source: OperationRecord["source"];
  source_hash: string | null;
  import_batch_id: string | null;
  created_at: string;
  local_updated_at: string | null;
}

export interface BackendPriceJson {
  id: string;
  instrument_id: string;
  date: string;
  price: string;
  source: PriceRecord["source"];
  local_updated_at: string | null;
}

export interface BackendFxRateJson {
  id: string;
  currency: string;
  date: string;
  rub_per_unit: string;
  source: FxRateRecord["source"];
  local_updated_at: string | null;
}

export interface BackendBalanceSnapshotJson {
  id: string;
  account_id: string;
  date: string;
  amount: string;
  local_updated_at: string | null;
}

export interface BackendExportJson {
  version: number;
  updated_at: string;
  accounts: BackendAccountJson[];
  instruments: BackendInstrumentJson[];
  operations: BackendOperationJson[];
  prices: BackendPriceJson[];
  fx_rates: BackendFxRateJson[];
  balance_snapshots: BackendBalanceSnapshotJson[];
}

/** Row shape of GET /api/imports (ImportBatchOut — errors as {row, error} dicts or null). */
export interface BackendImportBatchJson {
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
}

/**
 * Normalize a backend timestamp to millisecond-precision UTC ISO.
 * Handles `%fZ`, pydantic ISO with offset, and the envelope's duplicated
 * `+00:00Z` suffix. Microsecond precision is dropped (accepted divergence —
 * ordering within a row is never load-bearing client-side).
 */
export function normalizeTimestamp(value: string, field: string): string {
  let cleaned = value.replace(/([+-]\d{2}:?\d{2})Z$/, "$1");
  // Designator-less (naive) datetimes: backend stores naive datetimes as UTC,
  // and JS would otherwise parse them as browser-local — append Z to keep UTC.
  if (!/Z$|[+-]\d{2}:?\d{2}$/.test(cleaned)) cleaned += "Z";
  const ms = new Date(cleaned).getTime();
  if (Number.isNaN(ms)) {
    throw new MigrationMappingError(`Invalid timestamp for ${field}: ${JSON.stringify(value)}`);
  }
  return new Date(ms).toISOString();
}

/** NULL local_updated_at → `nowIso` stamp; otherwise normalize the stored value. */
function stamp(value: string | null, nowIso: string, field: string): string {
  return value === null || value === undefined ? nowIso : normalizeTimestamp(value, field);
}

/** Nullable timestamp: null/undefined (or omitted key) → null; otherwise normalize. */
function normalizeNullable(value: string | null | undefined, field: string): string | null {
  return value === null || value === undefined ? null : normalizeTimestamp(value, field);
}

export function mapAccount(row: BackendAccountJson, nowIso: string): AccountRecord {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    currency: row.currency,
    include_in_capital: row.include_in_capital,
    haircut_pct: row.haircut_pct,
    note: row.note,
    formula: row.formula,
    parent_id: row.parent_id,
    created_at: normalizeTimestamp(row.created_at, "accounts.created_at"),
    local_updated_at: stamp(row.local_updated_at, nowIso, "accounts.local_updated_at"),
  };
}

export function mapInstrument(row: BackendInstrumentJson, nowIso: string): InstrumentRecord {
  return {
    id: row.id,
    ticker: row.ticker,
    name: row.name,
    short_name: row.short_name,
    lat_name: row.lat_name,
    issue_name: row.issue_name,
    isin: row.isin,
    reg_number: row.reg_number,
    type_name: row.type_name,
    sec_type: row.sec_type,
    face_value: row.face_value,
    list_level: row.list_level === null || row.list_level === undefined ? null : String(row.list_level),
    mic: row.mic,
    sector: row.sector,
    currency: row.currency,
    aliases: row.aliases ?? [],
    moex_updated_at: normalizeNullable(row.moex_updated_at, "instruments.moex_updated_at"),
    created_at: normalizeTimestamp(row.created_at, "instruments.created_at"),
    local_updated_at: stamp(row.local_updated_at, nowIso, "instruments.local_updated_at"),
  };
}

export function mapOperation(row: BackendOperationJson, nowIso: string): OperationRecord {
  return {
    id: row.id,
    account_id: row.account_id,
    op_date: row.op_date,
    op_time: row.op_time,
    seq: row.seq,
    type: row.type,
    instrument_id: row.instrument_id,
    quantity: row.quantity,
    price: row.price,
    amount: row.amount,
    currency: row.currency,
    dividend_gross: row.dividend_gross,
    tax: row.tax,
    comment: row.comment,
    source: row.source,
    source_hash: row.source_hash,
    import_batch_id: row.import_batch_id,
    created_at: normalizeTimestamp(row.created_at, "operations.created_at"),
    local_updated_at: stamp(row.local_updated_at, nowIso, "operations.local_updated_at"),
  };
}

export function mapImportBatch(row: BackendImportBatchJson, nowIso: string): ImportBatchRecord {
  return {
    id: row.id,
    account_id: row.account_id,
    filename: row.filename,
    created_at: normalizeTimestamp(row.created_at, "import_batches.created_at"),
    rows_total: row.rows_total,
    rows_inserted: row.rows_inserted,
    rows_skipped: row.rows_skipped,
    rows_failed: row.rows_failed,
    errors: row.errors === null ? [] : formatImportErrors(row.errors),
    reverted_at: normalizeNullable(row.reverted_at, "import_batches.reverted_at"),
    // ImportBatchOut has no local_updated_at — always stamp (client records require non-null).
    local_updated_at: nowIso,
  };
}

export function mapPrice(row: BackendPriceJson, nowIso: string): PriceRecord {
  return {
    id: row.id,
    instrument_id: row.instrument_id,
    date: row.date,
    price: row.price,
    source: row.source,
    local_updated_at: stamp(row.local_updated_at, nowIso, "prices.local_updated_at"),
  };
}

export function mapFxRate(row: BackendFxRateJson, nowIso: string): FxRateRecord {
  return {
    id: row.id,
    currency: row.currency,
    date: row.date,
    rub_per_unit: row.rub_per_unit,
    source: row.source,
    local_updated_at: stamp(row.local_updated_at, nowIso, "fx_rates.local_updated_at"),
  };
}

export function mapBalanceSnapshot(row: BackendBalanceSnapshotJson, nowIso: string): BalanceSnapshotRecord {
  return {
    id: row.id,
    account_id: row.account_id,
    date: row.date,
    amount: row.amount,
    local_updated_at: stamp(row.local_updated_at, nowIso, "balance_snapshots.local_updated_at"),
  };
}

/** Full mapping: export JSON + batches JSON → SnapshotPayload. Row counts preserved. */
export function backendExportToSnapshotPayload(
  exportJson: BackendExportJson,
  batchesJson: BackendImportBatchJson[],
  nowIso: string = new Date().toISOString(),
): SnapshotPayload {
  return {
    version: exportJson.version,
    updated_at: normalizeTimestamp(exportJson.updated_at, "updated_at"),
    accounts: exportJson.accounts.map((r) => mapAccount(r, nowIso)),
    instruments: exportJson.instruments.map((r) => mapInstrument(r, nowIso)),
    operations: exportJson.operations.map((r) => mapOperation(r, nowIso)),
    import_batches: batchesJson.map((r) => mapImportBatch(r, nowIso)),
    prices: exportJson.prices.map((r) => mapPrice(r, nowIso)),
    fx_rates: exportJson.fx_rates.map((r) => mapFxRate(r, nowIso)),
    balance_snapshots: exportJson.balance_snapshots.map((r) => mapBalanceSnapshot(r, nowIso)),
    // The backend has no goals table — legacy migration never carries them.
    goals: [],
  };
}

/** Row counts per collection — for migration verification output. */
export function summarizeCounts(payload: SnapshotPayload): Record<string, number> {
  return {
    accounts: payload.accounts.length,
    instruments: payload.instruments.length,
    operations: payload.operations.length,
    import_batches: payload.import_batches.length,
    prices: payload.prices.length,
    fx_rates: payload.fx_rates.length,
    balance_snapshots: payload.balance_snapshots.length,
    goals: payload.goals?.length ?? 0,
  };
}

/**
 * Sanity checks before committing: unique ids, unique tickers (Dexie `&ticker`
 * index would abort the transaction otherwise), and FK integrity (operations →
 * accounts/instruments/import_batches, balance_snapshots → accounts, prices →
 * instruments, batches → accounts). Real data was verified orphan-free, so
 * strict failure is safe.
 */
export function assertMigrationSane(payload: SnapshotPayload): void {
  const collections: Array<[string, Array<{ id: string }>]> = [
    ["accounts", payload.accounts],
    ["instruments", payload.instruments],
    ["operations", payload.operations],
    ["import_batches", payload.import_batches],
    ["prices", payload.prices],
    ["fx_rates", payload.fx_rates],
    ["balance_snapshots", payload.balance_snapshots],
    ["goals", payload.goals ?? []],
  ];

  const idSets = new Map<string, Set<string>>();
  for (const [name, rows] of collections) {
    const ids = new Set<string>();
    for (const row of rows) {
      if (ids.has(row.id)) {
        throw new MigrationMappingError(`Duplicate id ${row.id} in ${name}`);
      }
      ids.add(row.id);
    }
    idSets.set(name, ids);
  }

  const tickers = new Set<string>();
  for (const inst of payload.instruments) {
    if (tickers.has(inst.ticker)) {
      throw new MigrationMappingError(`Duplicate ticker ${JSON.stringify(inst.ticker)} on instrument ${inst.id}`);
    }
    tickers.add(inst.ticker);
  }

  const requireRef = (name: string, field: string, value: string | null, refSet: Set<string>) => {
    if (value !== null && !refSet.has(value)) {
      throw new MigrationMappingError(`Orphan ${name}.${field}: ${value} (referenced row missing)`);
    }
  };

  const accountIds = idSets.get("accounts")!;
  const instrumentIds = idSets.get("instruments")!;
  const batchIds = idSets.get("import_batches")!;
  for (const op of payload.operations) {
    requireRef("operations", "account_id", op.account_id, accountIds);
    requireRef("operations", "instrument_id", op.instrument_id, instrumentIds);
    requireRef("operations", "import_batch_id", op.import_batch_id, batchIds);
  }
  for (const snap of payload.balance_snapshots) {
    requireRef("balance_snapshots", "account_id", snap.account_id, accountIds);
  }
  for (const price of payload.prices) {
    requireRef("prices", "instrument_id", price.instrument_id, instrumentIds);
  }
  for (const batch of payload.import_batches) {
    requireRef("import_batches", "account_id", batch.account_id, accountIds);
  }
}