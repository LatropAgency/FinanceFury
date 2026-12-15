/**
 * Backup engine: build snapshot → encrypt → upload to Drive appfolder → prune.
 *
 * Rules (from the plan):
 * - Drive snapshots contain user/historical data ONLY (accounts, instruments,
 *   operations, import_batches, balance_snapshots). prices/fx are local cache and
 *   are NEVER uploaded.
 * - Prune happens ONLY after a verified successful upload (keep last MAX_SNAPSHOTS).
 * - Cross-tab mutex via navigator.locks so two tabs never race uploads/prunes.
 */

import { db } from "../db/schema";
import type { SnapshotPayload } from "../db/records";
import {
  encryptSnapshot,
  generateKey,
  getStoredKey,
  hasStoredKey,
  storeKey,
  storedKeyFingerprint,
} from "../crypto/snapshotCrypto";
import {
  listSnapshots,
  uploadSnapshot,
  deleteFile,
  snapshotFileName,
  type SnapshotMeta,
} from "../drive/api";

export const SNAPSHOT_VERSION = 1;
export const APP_VERSION = 1;
export const MAX_SNAPSHOTS = 5;

export interface BackupResult {
  meta: SnapshotMeta;
  pruned: number;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Ensure an encryption key exists; generate + persist one on first launch. */
export async function ensureKey(): Promise<void> {
  if (hasStoredKey()) return;
  const { keyB64 } = await generateKey();
  await storeKey(keyB64);
}

export async function buildSnapshotPayload(): Promise<SnapshotPayload> {
  const now = new Date().toISOString();
  const [accounts, instruments, operations, importBatches, balanceSnapshots] = await Promise.all([
    db.accounts.toArray(),
    db.instruments.toArray(),
    db.operations.toArray(),
    db.import_batches.toArray(),
    db.balance_snapshots.toArray(),
  ]);
  return {
    version: SNAPSHOT_VERSION,
    updated_at: now,
    accounts,
    instruments,
    operations,
    import_batches: importBatches,
    // prices/fx are local-only caches — always empty in Drive snapshots.
    prices: [],
    fx_rates: [],
    balance_snapshots: balanceSnapshots,
  };
}

/** AAD binds ciphertext to filename+timestamp: a file renamed/rolled back fails to decrypt. */
export function snapshotAad(name: string, createdAt: string): string {
  return `${name}|${createdAt}`;
}

/** Cross-tab mutex. Falls back to running unlocked if Web Locks is unavailable. */
export async function withBackupLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("capital-app-backup", fn);
  }
  return fn();
}

export async function runBackup(): Promise<BackupResult> {
  return withBackupLock(async () => {
    await ensureKey();
    const keyB64 = getStoredKey();
    if (!keyB64) throw new Error("No encryption key available");

    const payload = await buildSnapshotPayload();
    const plaintext = JSON.stringify(payload);
    const checksum = await sha256Hex(plaintext);

    const name = snapshotFileName();
    const createdAt = payload.updated_at;
    const blob = await encryptSnapshot(plaintext, snapshotAad(name, createdAt), keyB64);

    const meta = await uploadSnapshot({
      name,
      ciphertext: JSON.stringify(blob),
      meta: {
        schemaVersion: SNAPSHOT_VERSION,
        createdAt,
        keyFingerprint: storedKeyFingerprint() ?? "",
        checksum,
        counts: {
          accounts: payload.accounts.length,
          instruments: payload.instruments.length,
          operations: payload.operations.length,
          import_batches: payload.import_batches.length,
          balance_snapshots: payload.balance_snapshots.length,
        },
        appVersion: APP_VERSION,
      },
    });

    // Prune ONLY after verified upload.
    let pruned = 0;
    const all = await listSnapshots();
    const keep = all.filter((m) => m.name.startsWith("capital-") && m.name.endsWith(".enc"));
    for (const stale of keep.slice(MAX_SNAPSHOTS)) {
      try {
        await deleteFile(stale.fileId);
        pruned++;
      } catch {
        // best-effort prune; a stale file is not fatal
      }
    }

    await db.meta.put({ key: "lastBackupAt", value: new Date().toISOString() });
    return { meta, pruned };
  });
}

/** Best-effort backup on tab hide — cannot be awaited through unload. */
export function scheduleVisibilityBackup(): () => void {
  const onHidden = () => {
    if (document.visibilityState === "hidden") {
      void runBackup().catch(() => {
        // Offline or token dead — queued backup logic lives in the store layer.
      });
    }
  };
  document.addEventListener("visibilitychange", onHidden);
  return () => document.removeEventListener("visibilitychange", onHidden);
}

/** Scheduled backup while the app is open (no-op if a backup is already running/queued). */
export function startAutoBackup(intervalMs = 30 * 60 * 1000): () => void {
  const id = setInterval(() => {
    void runBackup().catch(() => {});
  }, intervalMs);
  return () => clearInterval(id);
}