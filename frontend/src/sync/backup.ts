/**
 * Backup engine: build snapshot → encrypt → upload to Drive appfolder → prune.
 *
 * Rules (from the plan):
 * - Drive snapshots contain user/historical data ONLY (accounts, instruments,
 *   operations, import_batches, balance_snapshots, goals from v2 on). prices/fx
 *   are local cache and are NEVER uploaded.
 * - Prune happens ONLY after a verified successful upload (keep last MAX_SNAPSHOTS,
 *   counting the fresh copy).
 * - Cross-tab mutex via navigator.locks so two tabs never race uploads/prunes.
 * - Outcome is recorded in meta (lastBackupAt / lastBackupError*) so the UI can
 *   surface a retry banner after a background failure.
 */

import { isSignedIn } from "../drive/auth";
import { db, getMeta } from "../db/schema";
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

/** v2 adds the `goals` collection (version-gated read in restore.ts). */
export const SNAPSHOT_VERSION = 2;
export const APP_VERSION = 1;
export const MAX_SNAPSHOTS = 5;

/** Background backups skip when one succeeded within this window of now —
 * rapid hide/show cycles must not spam Drive with near-identical snapshots. */
export const BACKUP_THROTTLE_MS = 5 * 60 * 1000;

/** True when the last successful backup is recent enough to skip a new one. */
export function backupThrottled(lastBackupAt: string | null | undefined, nowMs: number): boolean {
  if (!lastBackupAt) return false;
  const at = Date.parse(lastBackupAt);
  return Number.isFinite(at) && nowMs - at < BACKUP_THROTTLE_MS;
}

/** Drive allows duplicate filenames, but a collision confuses history and the
 * name is bound into the AAD — suffix until unique (`base-2.enc`, `base-3.enc`…). */
export function uniqueSnapshotName(base: string, takenNames: Iterable<string>): string {
  const taken = new Set(takenNames);
  if (!taken.has(base)) return base;
  const dot = base.lastIndexOf(".");
  const stem = dot === -1 ? base : base.slice(0, dot);
  const ext = dot === -1 ? "" : base.slice(dot);
  let n = 2;
  let candidate = `${stem}-${n}${ext}`;
  while (taken.has(candidate)) {
    n++;
    candidate = `${stem}-${n}${ext}`;
  }
  return candidate;
}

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
  const [accounts, instruments, operations, importBatches, balanceSnapshots, goals] = await Promise.all([
    db.accounts.toArray(),
    db.instruments.toArray(),
    db.operations.toArray(),
    db.import_batches.toArray(),
    db.balance_snapshots.toArray(),
    db.goals.toArray(),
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
    goals,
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

async function doBackup(): Promise<BackupResult> {
  await ensureKey();
  const keyB64 = getStoredKey();
  if (!keyB64) throw new Error("No encryption key available");

  const payload = await buildSnapshotPayload();
  const plaintext = JSON.stringify(payload);
  const checksum = await sha256Hex(plaintext);

  // One list serves both purposes: filename uniqueness and the prune base.
  // Drive lists newest-first, so the fresh copy prepends to it below.
  const existing = await listSnapshots();
  const name = uniqueSnapshotName(snapshotFileName(), existing.map((m) => m.name));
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
        goals: payload.goals?.length ?? 0,
      },
      appVersion: APP_VERSION,
    },
  });

  // Prune ONLY after verified upload; the fresh copy counts toward the keep limit.
  const keep = [
    meta,
    ...existing.filter((m) => m.name.startsWith("capital-") && m.name.endsWith(".enc")),
  ];
  let pruned = 0;
  for (const stale of keep.slice(MAX_SNAPSHOTS)) {
    try {
      await deleteFile(stale.fileId);
      pruned++;
    } catch {
      // best-effort prune; a stale file is not fatal
    }
  }

  return { meta, pruned };
}

/** Outcome recording — the UI (banner, health dot) reads these meta keys.
 * One transaction so a crash can't leave lastBackupAt next to stale error keys. */
async function recordBackupSuccess(): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    await db.meta.put({ key: "lastBackupAt", value: new Date().toISOString() });
    await db.meta.delete("lastBackupErrorAt");
    await db.meta.delete("lastBackupError");
  });
}

export async function runBackup(): Promise<BackupResult> {
  return withBackupLock(async () => {
    try {
      const result = await doBackup();
      try {
        await recordBackupSuccess();
      } catch {
        // Upload verified but the outcome-meta write failed — NOT a backup
        // failure; don't record an error for a snapshot that is on Drive.
      }
      return result;
    } catch (err) {
      // Best-effort: a failed meta write must not mask the original error.
      try {
        await db.meta.put({ key: "lastBackupErrorAt", value: new Date().toISOString() });
        await db.meta.put({
          key: "lastBackupError",
          value: err instanceof Error ? err.message : String(err),
        });
      } catch {
        // meta unavailable — nothing more to do
      }
      throw err;
    }
  });
}

/** Best-effort backup on tab hide — cannot be awaited through unload. Skipped
 * when a backup succeeded within BACKUP_THROTTLE_MS (rapid hide/show cycles);
 * failures are recorded in meta by runBackup itself, surfaced by the UI banner. */
export function scheduleVisibilityBackup(): () => void {
  const onHidden = async () => {
    if (document.visibilityState !== "hidden") return;
    // Signed out = no Drive session: skip instead of spamming error meta.
    if (!isSignedIn()) return;
    try {
      if (backupThrottled(await getMeta("lastBackupAt"), Date.now())) return;
      await runBackup();
    } catch {
      // Offline or token dead — outcome already recorded in meta.
    }
  };
  document.addEventListener("visibilitychange", onHidden);
  return () => document.removeEventListener("visibilitychange", onHidden);
}

/** Scheduled backup while the app is open (no-op if a backup is already running/queued). */
export function startAutoBackup(intervalMs = 30 * 60 * 1000): () => void {
  const id = setInterval(() => {
    // Signed out = no Drive session: the tick is a no-op, not a recorded failure.
    if (!isSignedIn()) return;
    void runBackup().catch(() => {});
  }, intervalMs);
  return () => clearInterval(id);
}