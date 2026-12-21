/**
 * Restore engine: pick snapshot(s) from Drive → decrypt → checksum → atomic replace
 * of local Dexie data.
 *
 * Rules:
 * - Decrypt fully in memory, verify checksum + key fingerprint, THEN commit in a
 *   single Dexie rw transaction (clear + bulkPut per collection).
 * - On decrypt failure (wrong key / tampered blob) fall back to the NEXT older snapshot.
 * - prices/fx_rates local caches are NEVER touched by restore (they are not in snapshots).
 */

import { db } from "../db/schema";
import type { SnapshotPayload } from "../db/records";
import { decryptSnapshot, storedKeyFingerprint } from "../crypto/snapshotCrypto";
import { listSnapshots, downloadSnapshot, type SnapshotMeta } from "../drive/api";
import { snapshotAad } from "./backup";

export interface RestoreResult {
  meta: SnapshotMeta;
  counts: Record<string, number>;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export class KeyMismatchError extends Error {
  constructor(snapshotFingerprint: string) {
    super(
      `Snapshot was encrypted with a different key (fingerprint ${snapshotFingerprint.slice(0, 8)}…). ` +
        `Import the matching key in Settings → Backups.`,
    );
    this.name = "KeyMismatchError";
  }
}

/** Download + decrypt + verify one snapshot. Throws on any failure. */
export async function fetchAndDecryptSnapshot(meta: SnapshotMeta): Promise<SnapshotPayload> {
  const localFp = storedKeyFingerprint();
  if (localFp && meta.keyFingerprint && meta.keyFingerprint !== localFp) {
    throw new KeyMismatchError(meta.keyFingerprint);
  }

  const blobJson = await downloadSnapshot(meta);
  const blob = JSON.parse(blobJson) as { ivB64: string; tagB64: string; ciphertextB64: string };
  const plaintext = await decryptSnapshot(blob, snapshotAad(meta.name, meta.createdAt));

  const checksum = await sha256Hex(plaintext);
  if (checksum !== meta.checksum) {
    throw new Error(`Checksum mismatch for snapshot ${meta.name}`);
  }
  return JSON.parse(plaintext) as SnapshotPayload;
}

/** Commit payload into Dexie in one transaction. Only user-data collections.
 * Goals are version-gated: v2 snapshots carry them (replace local rows); v1
 * snapshots have no `goals` key, and local goals must survive untouched rather
 * than be wiped by an absent collection. */
async function commitSnapshot(payload: SnapshotPayload): Promise<Record<string, number>> {
  const goals = Array.isArray(payload.goals) ? payload.goals : null;
  await db.transaction("rw", [
    db.meta,
    db.accounts,
    db.instruments,
    db.operations,
    db.import_batches,
    db.balance_snapshots,
    db.goals,
  ], async () => {
    await Promise.all([
      db.accounts.clear(),
      db.instruments.clear(),
      db.operations.clear(),
      db.import_batches.clear(),
      db.balance_snapshots.clear(),
      ...(goals ? [db.goals.clear()] : []),
    ]);
    await db.accounts.bulkPut(payload.accounts);
    await db.instruments.bulkPut(payload.instruments);
    await db.operations.bulkPut(payload.operations);
    await db.import_batches.bulkPut(payload.import_batches);
    await db.balance_snapshots.bulkPut(payload.balance_snapshots);
    if (goals) await db.goals.bulkPut(goals);
    await db.meta.put({ key: "lastRestoreAt", value: new Date().toISOString() });
  });

  return {
    accounts: payload.accounts.length,
    instruments: payload.instruments.length,
    operations: payload.operations.length,
    import_batches: payload.import_batches.length,
    balance_snapshots: payload.balance_snapshots.length,
    ...(goals ? { goals: goals.length } : {}),
  };
}

/**
 * Restore the latest snapshot, falling back to older ones when a snapshot cannot be
 * decrypted or fails verification. Returns null if nothing usable was found.
 */
export async function restoreLatest(): Promise<RestoreResult | null> {
  const snapshots = await listSnapshots();
  for (const meta of snapshots) {
    try {
      const payload = await fetchAndDecryptSnapshot(meta);
      if (payload.version > 0 && !Array.isArray(payload.accounts)) {
        continue; // malformed payload — try next
      }
      if (payload.version >= 2 && !Array.isArray(payload.goals)) {
        continue; // v2 without a goals collection — malformed, try next
      }
      const counts = await commitSnapshot(payload);
      return { meta, counts };
    } catch (err) {
      if (err instanceof KeyMismatchError) throw err; // user action required, stop
      // decrypt/checksum/parse failure → fall back to older snapshot
    }
  }
  return null;
}

/** Restore a specific snapshot chosen in Settings (older snapshots picker). */
export async function restoreSpecific(meta: SnapshotMeta): Promise<RestoreResult> {
  const payload = await fetchAndDecryptSnapshot(meta);
  const counts = await commitSnapshot(payload);
  return { meta, counts };
}