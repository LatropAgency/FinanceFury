/**
 * Import-history helpers for the Operations page — the client-side port of
 * the backend's `linked_operations` count (`ImportRepository.count_operations`).
 */
import type { ImportBatchRecord, OperationRecord } from "@core/db/records";

/** Operations still linked to each import batch, keyed by batch id. */
export function batchLinkedCounts(
  operations: readonly OperationRecord[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const op of operations) {
    if (op.import_batch_id) {
      counts.set(op.import_batch_id, (counts.get(op.import_batch_id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Batches for the account scope (`null` = all accounts), newest first. */
export function scopeBatches(
  batches: readonly ImportBatchRecord[],
  accountId: string | null,
): ImportBatchRecord[] {
  return batches
    .filter((b) => accountId === null || b.account_id === accountId)
    .slice()
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}