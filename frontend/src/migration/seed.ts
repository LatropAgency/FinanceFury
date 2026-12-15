/**
 * One-shot migration seed: fetch legacy backend payloads → map → commit to Dexie.
 *
 * Browser-only. Fetches same-origin through the Vite dev proxy (`/api` → old
 * backend) by default, so no CORS is involved; pass `baseUrl` for a direct
 * origin. `apiKey` maps to the `x-api-key` header, required only when the old
 * backend has `sync_api_key` configured (backend/app/config.py).
 *
 * Commit rules mirror restore.ts (single `rw` transaction, clear + bulkPut per
 * collection) but ALSO seed `prices`/`fx_rates` — the migration seeds the local
 * caches (they are excluded from Drive snapshots and would otherwise be empty).
 */

import { db } from "../db/schema";
import type { SnapshotPayload } from "../db/records";
import {
  assertMigrationSane,
  backendExportToSnapshotPayload,
  summarizeCounts,
  type BackendExportJson,
  type BackendImportBatchJson,
} from "./mapping";

export interface MigrationOptions {
  /** Empty = same-origin (Vite proxy). E.g. "http://localhost:8000" for direct access. */
  baseUrl?: string;
  /** Old backend `sync_api_key`; omit when unset on the server. */
  apiKey?: string | null;
}

export interface MigrationResult {
  counts: Record<string, number>;
  /** Backend export envelope timestamp (normalized). */
  updated_at: string;
  payload: SnapshotPayload;
}

async function fetchJson(url: string, apiKey?: string | null): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (apiKey) headers["x-api-key"] = apiKey;
  let resp: Response;
  try {
    resp = await fetch(url, { headers });
  } catch (err) {
    throw new Error(`Migration fetch failed (${url}): ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!resp.ok) {
    throw new Error(`Migration fetch failed: ${url} → HTTP ${resp.status}`);
  }
  try {
    return await resp.json();
  } catch {
    throw new Error(`Migration fetch failed: ${url} → invalid JSON body`);
  }
}

const EXPORT_COLLECTIONS = ["accounts", "instruments", "operations", "prices", "fx_rates", "balance_snapshots"] as const;

/** Guards the export envelope shape (mirrors restore.ts payload checks). */
function assertExportShape(value: unknown): asserts value is BackendExportJson {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Migration fetch failed: export envelope is not a JSON object");
  }
  for (const name of EXPORT_COLLECTIONS) {
    if (!Array.isArray((value as Record<string, unknown>)[name])) {
      throw new Error(`Migration fetch failed: export envelope missing collection "${name}"`);
    }
  }
}

export async function migrateFromBackend(opts: MigrationOptions = {}): Promise<MigrationResult> {
  const base = (opts.baseUrl ?? "").replace(/\/+$/, "");
  const rawExport = await fetchJson(`${base}/api/sync/export`, opts.apiKey);
  assertExportShape(rawExport);
  const rawBatches = await fetchJson(`${base}/api/imports`, opts.apiKey);
  if (!Array.isArray(rawBatches)) {
    throw new Error("Migration fetch failed: /api/imports payload is not a JSON array");
  }
  const batchesJson = rawBatches as BackendImportBatchJson[];

  const payload = backendExportToSnapshotPayload(rawExport, batchesJson);
  assertMigrationSane(payload);

  await db.transaction(
    "rw",
    [
      db.meta,
      db.accounts,
      db.instruments,
      db.operations,
      db.import_batches,
      db.prices,
      db.fx_rates,
      db.balance_snapshots,
    ],
    async () => {
      await Promise.all([
        db.accounts.clear(),
        db.instruments.clear(),
        db.operations.clear(),
        db.import_batches.clear(),
        db.prices.clear(),
        db.fx_rates.clear(),
        db.balance_snapshots.clear(),
      ]);
      await Promise.all([
        db.accounts.bulkPut(payload.accounts),
        db.instruments.bulkPut(payload.instruments),
        db.operations.bulkPut(payload.operations),
        db.import_batches.bulkPut(payload.import_batches),
        db.prices.bulkPut(payload.prices),
        db.fx_rates.bulkPut(payload.fx_rates),
        db.balance_snapshots.bulkPut(payload.balance_snapshots),
      ]);
      await db.meta.put({ key: "lastMigrationAt", value: new Date().toISOString() });
      await db.meta.put({ key: "migrationSourceUpdatedAt", value: payload.updated_at });
    },
  );

  return { counts: summarizeCounts(payload), updated_at: payload.updated_at, payload };
}