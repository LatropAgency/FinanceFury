/**
 * Regression test: v1 → v2 Dexie upgrade (Phase 4 savings goals).
 *
 * Creates a v1 database via raw IndexedDB at native version 10 (Dexie v4+
 * opens native version = Dexie schema version × 10) with the v1 store
 * layout WITHOUT `goals`, seeds rows, then opens it through CapitalDb
 * (SCHEMA_VERSION 2 → native 20) and asserts the upgrade succeeds, the
 * `goals` store exists with keyPath `id`, and seeded rows survive.
 */
import "fake-indexeddb/auto";
import { describe, it, expect, afterAll } from "vitest";
import { CapitalDb, SCHEMA_VERSION } from "../schema";

const DB_NAME = "capital-app-upgrade-test";
const V1_NATIVE_VERSION = 10; // Dexie version 1 × 10

/** Open (create if needed) a v1 database at native version 10, seed rows. */
function createV1Db(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, V1_NATIVE_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;

      // v1 store layout (mirrors CapitalDb v1, WITHOUT `goals`).
      // NB: use createObjectStore's return value — IDBDatabase has no objectStore();
      // calling d.objectStore() throws, aborting the versionchange transaction.
      const accounts = d.createObjectStore("accounts", { keyPath: "id" });
      for (const idx of ["kind", "parent_id", "name"]) accounts.createIndex(idx, idx);

      const instruments = d.createObjectStore("instruments", { keyPath: "id" });
      instruments.createIndex("ticker", "ticker", { unique: true });

      const ops = d.createObjectStore("operations", { keyPath: "id" });
      ops.createIndex("account_id", "account_id");
      ops.createIndex("op_date", "op_date");
      ops.createIndex("[account_id+op_date]", ["account_id", "op_date"]);
      ops.createIndex("type", "type");
      ops.createIndex("instrument_id", "instrument_id");
      ops.createIndex("import_batch_id", "import_batch_id");

      const batches = d.createObjectStore("import_batches", { keyPath: "id" });
      batches.createIndex("account_id", "account_id");
      batches.createIndex("created_at", "created_at");

      const prices = d.createObjectStore("prices", { keyPath: "id" });
      prices.createIndex("instrument_id", "instrument_id");
      prices.createIndex("date", "date");
      prices.createIndex("[instrument_id+date]", ["instrument_id", "date"]);

      const fx = d.createObjectStore("fx_rates", { keyPath: "id" });
      fx.createIndex("currency", "currency");
      fx.createIndex("date", "date");
      fx.createIndex("[currency+date]", ["currency", "date"]);

      const snaps = d.createObjectStore("balance_snapshots", { keyPath: "id" });
      snaps.createIndex("account_id", "account_id");
      snaps.createIndex("date", "date");
      snaps.createIndex("[account_id+date]", ["account_id", "date"]);

      d.createObjectStore("meta", { keyPath: "key" });

      // Seed v1 rows.
      const tx = req.transaction!;
      tx.objectStore("accounts").put({
        id: "acc-1",
        name: "Broker",
        kind: "broker",
        currency: "RUB",
        include_in_capital: true,
        haircut_pct: "0.0000",
        note: null,
        formula: null,
        parent_id: null,
        created_at: "2024-01-01T00:00:00.000Z",
        local_updated_at: "2024-01-01T00:00:00.000Z",
      });
      tx.objectStore("accounts").put({
        id: "acc-2",
        name: "Savings",
        kind: "bank",
        currency: "RUB",
        include_in_capital: true,
        haircut_pct: "0.0000",
        note: null,
        formula: null,
        parent_id: "acc-1",
        created_at: "2024-01-01T00:00:00.000Z",
        local_updated_at: "2024-01-01T00:00:00.000Z",
      });
      tx.objectStore("meta").put({ key: "schemaVersion", value: "1" });
    };
    req.onsuccess = () => {
      req.result.close();
      resolve();
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("v1 open blocked"));
  });
}

/** Read-only open at the given native version (no upgrade handler). */
function openRaw(name: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let db: CapitalDb | null = null;

afterAll(async () => {
  try {
    if (db) {
      await db.delete();
      db = null;
    }
  } catch {
    // Connection already gone — deleteDatabase below is the safety net.
  }
  // Safety net if Dexie never opened (partial state).
  indexedDB.deleteDatabase(DB_NAME);
});

describe("v1 → v2 schema upgrade", () => {
  it("upgrades a v1 database, adds the goals store, keeps seeded rows", async () => {
    await createV1Db();

    db = new CapitalDb(DB_NAME);
    // Throws UpgradeError (or similar) if the upgrade path is broken.
    await db.open();
    expect(SCHEMA_VERSION).toBe(2);

    // Seeded rows survive the upgrade.
    expect(await db.accounts.get("acc-2")).toMatchObject({
      id: "acc-2",
      name: "Savings",
      parent_id: "acc-1",
    });

    // `goals` store exists with keyPath `id` — verified against raw IndexedDB.
    const raw = await openRaw(DB_NAME, SCHEMA_VERSION * 10);
    expect(raw.objectStoreNames.contains("goals")).toBe(true);
    // objectStore() lives on the transaction, not on IDBDatabase.
    const goals = raw.transaction("goals", "readonly").objectStore("goals");
    expect(goals.keyPath).toBe("id");
    expect(goals.indexNames.contains("target_date")).toBe(true);
    raw.close();
  });
});