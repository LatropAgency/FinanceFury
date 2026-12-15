/**
 * DB-level tests for db/balances.ts (Dexie integration over fake-indexeddb).
 *
 * Verifies the backend-faithful behaviors: account check, upsert counting,
 * batch counters, error serialization, revert quirk (operations deleted,
 * balance snapshots NOT deleted), export joins/sorting/formatting.
 */
import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { db } from "../schema";
import type { AccountRecord, OperationRecord } from "../records";
import {
  importBalancesCsv,
  revertImportBatch,
  exportBalancesCsv,
  AccountNotFoundError,
  BalancesImportFatalError,
  ImportBatchNotFoundError,
  BatchAlreadyRevertedError,
} from "../balances";
import {
  DECIMAL_CONVERSION_ERROR,
  AMOUNT_OVERFLOW_ERROR,
  BALANCES_TEMPLATE_CSV,
} from "../../domain/balancesCsv";

function makeAccount(overrides: Partial<AccountRecord> = {}): AccountRecord {
  return {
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
    ...overrides,
  };
}

let nextOpId = 0;
function makeOperation(overrides: Partial<OperationRecord> = {}): OperationRecord {
  nextOpId += 1;
  return {
    id: `op-${nextOpId}`,
    account_id: "acc-1",
    op_date: "2026-01-01",
    op_time: null,
    seq: 0,
    type: "buy",
    instrument_id: null,
    quantity: null,
    price: null,
    amount: "100",
    currency: "RUB",
    dividend_gross: null,
    tax: null,
    comment: null,
    source: "manual",
    source_hash: null,
    import_batch_id: null,
    created_at: "2024-01-01T00:00:00.000Z",
    local_updated_at: "2024-01-01T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(async () => {
  await Promise.all([
    db.accounts.clear(),
    db.operations.clear(),
    db.import_batches.clear(),
    db.balance_snapshots.clear(),
  ]);
  await db.accounts.put(makeAccount());
});

describe("importBalancesCsv", () => {
  it("imports the template CSV: batch counters + quantized snapshots", async () => {
    const batch = await importBalancesCsv("acc-1", BALANCES_TEMPLATE_CSV);

    expect(batch.rows_total).toBe(3);
    expect(batch.rows_inserted).toBe(3);
    expect(batch.rows_skipped).toBe(0);
    expect(batch.rows_failed).toBe(0);
    expect(batch.errors).toEqual([]);
    expect(batch.filename).toBe("balances.csv"); // default when filename omitted
    expect(batch.account_id).toBe("acc-1");
    expect(batch.reverted_at).toBeNull();
    expect(batch.created_at).toMatch(/^\d{4}-/); // ISO timestamp

    const snapshots = await db.balance_snapshots.toArray();
    expect(snapshots).toHaveLength(3);
    expect(new Set(snapshots.map((s) => s.amount))).toEqual(
      new Set(["1000.00000000", "1500.50000000", "2000.75000000"]),
    );
  });

  it("accepts Uint8Array content (BOM stripped by the parser)", async () => {
    const bytes = new TextEncoder().encode("\uFEFFdate;amount\n2026-01-01;5\n");
    await importBalancesCsv("acc-1", bytes);
    const snapshots = await db.balance_snapshots.toArray();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].amount).toBe("5.00000000");
  });

  it("respects a custom filename; null falls back to the default", async () => {
    const named = await importBalancesCsv("acc-1", "date;amount\n2026-01-01;5\n", "my.csv");
    expect(named.filename).toBe("my.csv");
    const defaulted = await importBalancesCsv("acc-1", "date;amount\n2026-01-02;6\n", null);
    expect(defaulted.filename).toBe("balances.csv");
  });

  it("throws AccountNotFoundError for an unknown account (404 parity)", async () => {
    await expect(importBalancesCsv("nope", "date;amount\n2026-01-01;5\n")).rejects.toThrow(
      AccountNotFoundError,
    );
    await expect(importBalancesCsv("nope", "date;amount\n2026-01-01;5\n")).rejects.toThrow(
      "Account not found",
    );
    // no batch written
    expect(await db.import_batches.count()).toBe(0);
  });

  it("throws BalancesImportFatalError with the backend's exact detail strings", async () => {
    await expect(importBalancesCsv("acc-1", "")).rejects.toThrow(BalancesImportFatalError);
    await expect(importBalancesCsv("acc-1", "date;amount\n")).rejects.toThrow(
      "CSV must have a header row and at least one data row",
    );
    await expect(importBalancesCsv("acc-1", "foo;bar\n1;2\n")).rejects.toThrow(
      "CSV must include 'date' and 'amount' columns: 'date' is not in list",
    );
    expect(await db.import_batches.count()).toBe(0);
    expect(await db.balance_snapshots.count()).toBe(0);
  });

  it("upsert overwrites existing (account, date) and counts it in rows_inserted", async () => {
    await importBalancesCsv("acc-1", "date;amount\n2026-01-01;1000\n");
    const second = await importBalancesCsv("acc-1", "date;amount\n2026-01-01;2500.25\n");

    const snapshots = await db.balance_snapshots.where("account_id").equals("acc-1").toArray();
    expect(snapshots).toHaveLength(1); // no duplicate row
    expect(snapshots[0].amount).toBe("2500.25000000"); // updated
    expect(second.rows_inserted).toBe(1); // backend counts updates too
    expect(second.rows_total).toBe(1);
  });

  it("collects per-row errors into the batch record (row N: message convention)", async () => {
    const batch = await importBalancesCsv(
      "acc-1",
      "date;amount\n2026-01-01;abc\n2026-01-02;1e13\n2026-01-03;42\n",
    );

    expect(batch.rows_total).toBe(3);
    expect(batch.rows_inserted).toBe(1); // only the valid row upserted
    expect(batch.rows_failed).toBe(2);
    expect(batch.errors).toEqual([
      `row 2: ${DECIMAL_CONVERSION_ERROR}`,
      `row 3: ${AMOUNT_OVERFLOW_ERROR}`,
    ]);

    const snapshots = await db.balance_snapshots.toArray();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].date).toBe("2026-01-03");
  });

  it("per-account imports do not collide across accounts", async () => {
    await db.accounts.put(makeAccount({ id: "acc-2", name: "Bank", kind: "bank" }));
    await importBalancesCsv("acc-1", "date;amount\n2026-01-01;1000\n");
    await importBalancesCsv("acc-2", "date;amount\n2026-01-01;7\n");

    const snapshots = await db.balance_snapshots.toArray();
    expect(snapshots).toHaveLength(2); // distinct (account_id, date) keys
  });
});

describe("revertImportBatch", () => {
  it("throws ImportBatchNotFoundError (404 parity)", async () => {
    await expect(revertImportBatch("nope")).rejects.toThrow(ImportBatchNotFoundError);
    await expect(revertImportBatch("nope")).rejects.toThrow("Import batch not found");
  });

  it("throws BatchAlreadyRevertedError on a second revert (409 parity)", async () => {
    const batch = await importBalancesCsv("acc-1", "date;amount\n2026-01-01;5\n");
    await revertImportBatch(batch.id);
    await expect(revertImportBatch(batch.id)).rejects.toThrow(BatchAlreadyRevertedError);
    await expect(revertImportBatch(batch.id)).rejects.toThrow("Import batch already reverted");
  });

  it("QUIRK: deletes linked operations but leaves balance snapshots in place", async () => {
    const batch = await importBalancesCsv("acc-1", "date;amount\n2026-01-01;1000\n");
    await db.operations.put(makeOperation({ import_batch_id: batch.id }));
    await db.operations.put(makeOperation({ import_batch_id: "other-batch" }));

    const reverted = await revertImportBatch(batch.id);
    expect(reverted.reverted_at).toMatch(/^\d{4}-/);

    // backend deletes only operations by import_batch_id...
    expect(await db.operations.where("import_batch_id").equals(batch.id).count()).toBe(0);
    expect(await db.operations.count()).toBe(1); // other batch's operation stays
    // ...balance_snapshots have NO import_batch_id → untouched (the quirk)
    expect(await db.balance_snapshots.count()).toBe(1);
  });
});

describe("exportBalancesCsv", () => {
  it("exports header-only CSV when there are no snapshots", async () => {
    const result = await exportBalancesCsv("acc-1");
    expect(result.csv).toBe("\uFEFFdate;amount;account_name;parent_name;currency;kind;note");
    expect(result.filename).toBe("balances.csv");
  });

  it("sorts date DESC, strips trailing zeros, joins account/parent, BOM prefix", async () => {
    await db.accounts.put(
      makeAccount({ id: "acc-2", name: "Sub", kind: "bank", parent_id: "acc-1", note: "sub note" }),
    );
    await importBalancesCsv("acc-1", "date;amount\n2026-01-01;1000\n2026-01-03;2000.50\n");
    await importBalancesCsv("acc-2", "date;amount\n2026-01-02;7\n");

    const result = await exportBalancesCsv(); // all accounts
    expect(result.filename).toBe("all_balances.csv");
    expect(result.csv).toBe(
      "\uFEFFdate;amount;account_name;parent_name;currency;kind;note\n" +
        "2026-01-03;2000.5;Broker;;RUB;broker;\n" +
        "2026-01-02;7;Sub;Broker;RUB;bank;sub note\n" +
        "2026-01-01;1000;Broker;;RUB;broker;",
    );
  });

  it("per-account export filters and keeps the balances.csv filename", async () => {
    await importBalancesCsv("acc-1", "date;amount\n2026-01-01;1000\n");
    // seed a second account + snapshot manually
    await db.accounts.put(makeAccount({ id: "acc-2", name: "Bank", kind: "bank" }));
    await db.balance_snapshots.put({
      id: "snap-x",
      account_id: "acc-2",
      date: "2026-01-02",
      amount: "5.00000000",
      local_updated_at: "2024-01-01T00:00:00.000Z",
    });

    const result = await exportBalancesCsv("acc-1");
    expect(result.filename).toBe("balances.csv");
    expect(result.csv).toBe(
      "\uFEFFdate;amount;account_name;parent_name;currency;kind;note\n" +
        "2026-01-01;1000;Broker;;RUB;broker;",
    );
  });

  it("drops orphan snapshots whose account is gone (inner-join parity)", async () => {
    await db.balance_snapshots.put({
      id: "snap-orphan",
      account_id: "deleted-account",
      date: "2026-01-01",
      amount: "9.00000000",
      local_updated_at: "2024-01-01T00:00:00.000Z",
    });
    const result = await exportBalancesCsv();
    expect(result.csv).toBe("\uFEFFdate;amount;account_name;parent_name;currency;kind;note");
  });
});