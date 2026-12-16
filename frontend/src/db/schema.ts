import Dexie, { type Table } from "dexie";
import type {
  AccountRecord,
  BalanceSnapshotRecord,
  FxRateRecord,
  GoalRecord,
  ImportBatchRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
} from "./records";

export const SCHEMA_VERSION = 2;

/** Key-value meta store: schemaVersion, lastBackupAt, drive config, auth tokens. */
export interface MetaEntry {
  key: string;
  value: string;
}

export class CapitalDb extends Dexie {
  accounts!: Table<AccountRecord, string>;
  instruments!: Table<InstrumentRecord, string>;
  operations!: Table<OperationRecord, string>;
  import_batches!: Table<ImportBatchRecord, string>;
  prices!: Table<PriceRecord, string>;
  fx_rates!: Table<FxRateRecord, string>;
  balance_snapshots!: Table<BalanceSnapshotRecord, string>;
  goals!: Table<GoalRecord, string>;
  meta!: Table<MetaEntry, string>;

  constructor(name = "capital-app") {
    super(name);
    this.version(SCHEMA_VERSION).stores({
      accounts: "id, kind, parent_id, name",
      instruments: "id, &ticker", // ticker unique — cannot list plain + &ticker (same index name)
      operations:
        "id, account_id, op_date, [account_id+op_date], type, instrument_id, import_batch_id",
      import_batches: "id, account_id, created_at",
      prices: "id, instrument_id, date, [instrument_id+date]",
      fx_rates: "id, currency, date, [currency+date]",
      balance_snapshots: "id, account_id, date, [account_id+date]",
      goals: "id, target_date",
      meta: "key",
    });
  }
}

export const db = new CapitalDb();

/** Request persistent storage (mitigates iOS Safari ~7-day eviction of non-persistent IDB). */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // non-fatal
  }
  return false;
}

export async function getMeta(key: string): Promise<string | undefined> {
  const row = await db.meta.get(key);
  return row?.value;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await db.meta.put({ key, value });
}

export async function isDbEmpty(): Promise<boolean> {
  const [accounts, operations] = await Promise.all([
    db.accounts.count(),
    db.operations.count(),
  ]);
  return accounts === 0 && operations === 0;
}