/**
 * Dexie integration for balances CSV import/export — client-side ports of:
 * - `POST /api/imports/balances` (backend/app/api/imports.py:92-155)
 * - `POST /api/imports/{batch_id}/revert` (backend/app/api/imports.py:78-89)
 * - `GET /api/balances/export` (backend/app/api/balances.py:89-120)
 *
 * Faithfulness notes:
 * - Fatal problems (404 account / 400 empty file / 400 header) throw typed
 *   errors carrying the backend's exact detail strings; per-row problems are
 *   collected into the batch record like the backend's `errors` list
 *   (serialized as "row N: message" per project convention).
 * - Upsert counts updates of existing rows in `rows_inserted`, exactly like
 *   the backend (`inserted += 1` after ANY successful upsert).
 * - REVERT QUIRK: the backend deletes only `operations` by `import_batch_id`;
 *   `balance_snapshots` has NO import_batch_id column, so reverting a balances
 *   import does NOT delete balance snapshots. Reproduced deliberately.
 * - `local_updated_at`: the backend leaves it NULL on balances and ImportBatch
 *   has no such column; client records require a non-null string, so the client
 *   stamps writes with the current time (accepted divergence — sync-safe).
 * - Export date ties: Postgres heap-orders equal dates; the client keeps the
 *   stable array order (accepted divergence).
 */

import { db } from "./schema";
import type { AccountRecord, BalanceSnapshotRecord, ImportBatchRecord } from "./records";
import {
  parseBalancesCsv,
  formatBalancesErrors,
  buildBalancesCsv,
  balancesExportFilename,
  type BalanceExportRow,
} from "../domain/balancesCsv";

/** 404 equivalent: the target account does not exist. */
export class AccountNotFoundError extends Error {
  constructor() {
    super("Account not found");
    this.name = "AccountNotFoundError";
  }
}

/** 400 equivalent: fatal CSV problem (empty file / header shape). */
export class BalancesImportFatalError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "BalancesImportFatalError";
  }
}

/** 404 equivalent for revert: unknown batch id. */
export class ImportBatchNotFoundError extends Error {
  constructor() {
    super("Import batch not found");
    this.name = "ImportBatchNotFoundError";
  }
}

/** 409 equivalent for revert: batch already reverted. */
export class BatchAlreadyRevertedError extends Error {
  constructor() {
    super("Import batch already reverted");
    this.name = "BatchAlreadyRevertedError";
  }
}

/**
 * Import a balances CSV (`date;amount`) into local Dexie, mirroring the
 * backend flow: account check → parse (fatal errors throw) → batch record →
 * per-row upsert by `[account_id+date]` → counters + errors on the batch.
 *
 * `filename` defaults to `"balances.csv"` like the backend
 * (`file.filename or "balances.csv"`).
 */
export async function importBalancesCsv(
  accountId: string,
  content: string | Uint8Array,
  filename?: string | null,
): Promise<ImportBatchRecord> {
  const account = await db.accounts.get(accountId);
  if (!account) {
    throw new AccountNotFoundError();
  }

  const parsed = parseBalancesCsv(content);
  if (!parsed.ok) {
    throw new BalancesImportFatalError(parsed.error);
  }

  const now = new Date().toISOString();
  const batch: ImportBatchRecord = {
    id: crypto.randomUUID(),
    account_id: accountId,
    filename: filename || "balances.csv",
    created_at: now,
    rows_total: parsed.rowCount,
    rows_inserted: 0,
    rows_skipped: 0,
    rows_failed: parsed.errors.length,
    errors: formatBalancesErrors(parsed.errors),
    reverted_at: null,
    local_updated_at: now,
  };

  let inserted = 0;
  await db.transaction("rw", [db.balance_snapshots, db.import_batches], async () => {
    for (const row of parsed.rows) {
      // Backend upsert: existing (account, date) → update amount; else insert.
      // BOTH count toward rows_inserted. Compound index lookup — Table.get()
      // would query the string primary key and never match.
      const existing = await db.balance_snapshots
        .where("[account_id+date]")
        .equals([accountId, row.date])
        .first();
      if (existing) {
        existing.amount = row.amount;
        existing.local_updated_at = now;
        await db.balance_snapshots.put(existing);
      } else {
        const record: BalanceSnapshotRecord = {
          id: crypto.randomUUID(),
          account_id: accountId,
          date: row.date,
          amount: row.amount,
          local_updated_at: now,
        };
        await db.balance_snapshots.put(record);
      }
      inserted += 1;
    }
    batch.rows_inserted = inserted;
    await db.import_batches.put(batch);
  });

  return batch;
}

/**
 * Revert an import batch, mirroring the backend `revert_batch`:
 * delete operations linked to the batch and stamp `reverted_at`.
 * Balance snapshots are NOT touched (backend quirk — balances have no
 * import_batch_id column), so reverting a balances import is a data no-op.
 */
export async function revertImportBatch(batchId: string): Promise<ImportBatchRecord> {
  const batch = await db.import_batches.get(batchId);
  if (!batch) {
    throw new ImportBatchNotFoundError();
  }
  if (batch.reverted_at !== null) {
    throw new BatchAlreadyRevertedError();
  }

  const revertedAt = new Date().toISOString();
  await db.transaction("rw", [db.operations, db.import_batches], async () => {
    await db.operations.where("import_batch_id").equals(batchId).delete();
    batch.reverted_at = revertedAt;
    await db.import_batches.put(batch);
  });

  return batch;
}

export interface ExportBalancesResult {
  /** utf-8-sig CSV text: BOM prefix, `\n` joins, no trailing newline. */
  csv: string;
  /** Backend filename rule: per-account vs. full export. */
  filename: string;
}

/**
 * Export balance snapshots as the backend's semicolon CSV
 * (`date;amount;account_name;parent_name;currency;kind;note`), sorted
 * `date DESC`. Pass `null`/`undefined`/`""` for the all-accounts export.
 */
export async function exportBalancesCsv(accountId?: string | null): Promise<ExportBalancesResult> {
  let snapshots: BalanceSnapshotRecord[];
  if (accountId) {
    snapshots = await db.balance_snapshots.where("account_id").equals(accountId).toArray();
  } else {
    snapshots = await db.balance_snapshots.toArray();
  }

  // Backend `order_by(date.desc())`; equal dates keep stable array order.
  snapshots.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const accounts = await db.accounts.toArray();
  const byId = new Map<string, AccountRecord>(accounts.map((a) => [a.id, a]));

  const rows: BalanceExportRow[] = [];
  for (const snap of snapshots) {
    const account = byId.get(snap.account_id);
    if (!account) continue; // backend inner join drops orphan rows
    const parent = account.parent_id ? byId.get(account.parent_id) : undefined;
    rows.push({
      date: snap.date,
      amount: snap.amount,
      account_name: account.name,
      parent_name: parent ? parent.name : null,
      currency: account.currency,
      kind: account.kind,
      note: account.note,
    });
  }

  return {
    csv: buildBalancesCsv(rows),
    filename: balancesExportFilename(accountId),
  };
}