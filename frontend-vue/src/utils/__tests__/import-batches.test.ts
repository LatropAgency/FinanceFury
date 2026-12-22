import { describe, it, expect } from "vitest";
import type { ImportBatchRecord, OperationRecord } from "@core/db/records";
import { batchLinkedCounts, scopeBatches } from "../import-batches";

function op(id: string, batchId: string | null): OperationRecord {
  return {
    id,
    account_id: "acc-1",
    op_date: "2026-12-01",
    op_time: null,
    seq: 1,
    type: "buy",
    instrument_id: null,
    quantity: "1",
    price: "100",
    amount: "100",
    currency: "RUB",
    dividend_gross: null,
    tax: null,
    comment: null,
    source: "finam_csv",
    source_hash: null,
    import_batch_id: batchId,
    created_at: "2026-12-01T00:00:00Z",
    local_updated_at: "2026-12-01T00:00:00Z",
  };
}

function batch(id: string, createdAt: string, accountId: string | null): ImportBatchRecord {
  return {
    id,
    account_id: accountId,
    filename: `${id}.csv`,
    created_at: createdAt,
    rows_total: 0,
    rows_inserted: 0,
    rows_skipped: 0,
    rows_failed: 0,
    errors: [],
    reverted_at: null,
    local_updated_at: createdAt,
  };
}

describe("batchLinkedCounts", () => {
  it("counts operations per batch and ignores manual rows", () => {
    const counts = batchLinkedCounts([
      op("o1", "batch-1"),
      op("o2", "batch-1"),
      op("o3", "batch-2"),
      op("o4", null),
    ]);
    expect(counts.get("batch-1")).toBe(2);
    expect(counts.get("batch-2")).toBe(1);
    expect(counts.size).toBe(2); // manual rows (null batch) are not counted
  });

  it("returns an empty map when no operation carries a batch id", () => {
    expect(batchLinkedCounts([op("o1", null)]).size).toBe(0);
  });
});

describe("scopeBatches", () => {
  const batches = [
    batch("b1", "2026-12-01T10:00:00Z", "acc-1"),
    batch("b2", "2026-12-03T10:00:00Z", "acc-2"),
    batch("b3", "2026-12-02T10:00:00Z", null),
  ];

  it("returns all batches newest first when the scope is null", () => {
    expect(scopeBatches(batches, null).map((b) => b.id)).toEqual(["b2", "b3", "b1"]);
  });

  it("filters by account id and keeps newest first", () => {
    expect(scopeBatches(batches, "acc-1").map((b) => b.id)).toEqual(["b1"]);
    expect(scopeBatches(batches, "acc-2").map((b) => b.id)).toEqual(["b2"]);
  });

  it("does not mutate the input array", () => {
    const input = [batch("x", "2026-12-01T10:00:00Z", null), batch("y", "2026-12-02T10:00:00Z", null)];
    scopeBatches(input, null);
    expect(input.map((b) => b.id)).toEqual(["x", "y"]);
  });
});