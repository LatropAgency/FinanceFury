/**
 * Unit tests for migration/mapping.ts — backend JSON → SnapshotPayload.
 * Fixture mirrors the real backend capture quirks (see fixtures.ts).
 */
import { describe, it, expect } from "vitest";
import {
  backendExportToSnapshotPayload,
  assertMigrationSane,
  summarizeCounts,
  normalizeTimestamp,
  MigrationMappingError,
} from "../mapping";
import { fixtureExport, fixtureBatches } from "./fixtures";

const NOW = "2026-12-10T12:00:00.000Z";

function mapped() {
  return backendExportToSnapshotPayload(fixtureExport(), fixtureBatches(), NOW);
}

describe("normalizeTimestamp", () => {
  it("normalizes %fZ entity format to millisecond ISO (drops microseconds)", () => {
    expect(normalizeTimestamp("2026-11-02T09:19:35.819258Z", "f")).toBe("2026-11-02T09:19:35.819Z");
  });

  it("normalizes the envelope's duplicated +00:00Z suffix (backend isoformat()+\"Z\" quirk)", () => {
    expect(normalizeTimestamp("2026-12-10T09:22:05.239436+00:00Z", "updated_at")).toBe("2026-12-10T09:22:05.239Z");
  });

  it("normalizes plain offset ISO (pydantic style)", () => {
    expect(normalizeTimestamp("2026-11-04T08:05:57.852737+00:00", "f")).toBe("2026-11-04T08:05:57.852Z");
  });

  it("treats designator-less naive timestamps as UTC (backend stores naive datetimes as UTC)", () => {
    expect(normalizeTimestamp("2026-11-02T09:19:35.819258", "f")).toBe("2026-11-02T09:19:35.819Z");
  });

  it("throws MigrationMappingError on invalid timestamps", () => {
    expect(() => normalizeTimestamp("not-a-date", "f")).toThrow(MigrationMappingError);
  });
});

describe("backendExportToSnapshotPayload", () => {
  it("preserves row counts across all collections", () => {
    const payload = mapped();
    expect(summarizeCounts(payload)).toEqual({
      accounts: 2,
      instruments: 2,
      operations: 2,
      import_batches: 2,
      prices: 1,
      fx_rates: 1,
      balance_snapshots: 1,
      goals: 0,
    });
  });

  it("stamps NULL local_updated_at with nowIso everywhere", () => {
    const payload = mapped();
    for (const row of [...payload.accounts, ...payload.instruments, ...payload.operations, ...payload.prices, ...payload.fx_rates, ...payload.balance_snapshots, ...payload.import_batches]) {
      expect(row.local_updated_at).toBe(NOW);
    }
  });

  it("converts list_level Integer → string, null stays null", () => {
    const payload = mapped();
    expect(payload.instruments[0].list_level).toBe("2");
    expect(payload.instruments[1].list_level).toBeNull();
  });

  it("converts null aliases → []", () => {
    const payload = mapped();
    expect(payload.instruments[0].aliases).toEqual(["SBERM"]);
    expect(payload.instruments[1].aliases).toEqual([]);
  });

  it("serializes batch errors dicts to \"row N: message\" strings; null → []", () => {
    const payload = mapped();
    expect(payload.import_batches[0].errors).toEqual([]);
    expect(payload.import_batches[1].errors).toEqual(["row 3: [<class 'decimal.ConversionSyntax'>]"]);
  });

  it("preserves NULL batch account_id", () => {
    const payload = mapped();
    expect(payload.import_batches[1].account_id).toBeNull();
    expect(payload.import_batches[0].account_id).toBe("acc-broker");
  });

  it("keeps money strings verbatim (8-decimal Numeric storage, zero haircut quirk)", () => {
    const payload = mapped();
    expect(payload.accounts[0].haircut_pct).toBe("0.0000"); // falsy-in-Python quirk, kept as-is
    expect(payload.accounts[1].haircut_pct).toBe("0.0500");
    expect(payload.operations[0].quantity).toBe("160.00000000");
    expect(payload.operations[0].amount).toBe("17920.00000000");
    expect(payload.balance_snapshots[0].amount).toBe("7978.25000000");
    expect(payload.prices[0].price).toBe("309.20000000");
    expect(payload.fx_rates[0].rub_per_unit).toBe("81.25000000");
  });

  it("passes through op_time HH:MM:SS and null", () => {
    const payload = mapped();
    expect(payload.operations[0].op_time).toBe("10:21:05");
    expect(payload.operations[1].op_time).toBeNull();
  });

  it("normalizes envelope updated_at with duplicated suffix", () => {
    expect(mapped().updated_at).toBe("2026-12-10T09:22:05.239Z");
    expect(mapped().version).toBe(1);
    // Backend has no goals table — migration always yields an empty set.
    expect(mapped().goals).toEqual([]);
  });

  it("passes through reverted_at and source_hash", () => {
    const payload = mapped();
    expect(payload.import_batches[1].reverted_at).toBe("2026-11-04T08:04:02.539Z");
    expect(payload.operations[0].import_batch_id).toBe("batch-1");
    expect(payload.operations[0].source_hash).toContain("fb4ad16c");
    expect(payload.operations[1].source_hash).toBeNull();
  });

  it("treats omitted nullable timestamp keys as null (field-whitelist drift)", () => {
    const exportJson = fixtureExport();
    delete (exportJson.instruments[1] as { moex_updated_at?: string | null }).moex_updated_at;
    const batches = fixtureBatches();
    delete (batches[1] as { reverted_at?: string | null }).reverted_at;
    const payload = backendExportToSnapshotPayload(exportJson, batches, NOW);
    expect(payload.instruments[1].moex_updated_at).toBeNull();
    expect(payload.import_batches[1].reverted_at).toBeNull();
  });
});

describe("assertMigrationSane", () => {
  it("accepts the clean fixture", () => {
    expect(() => assertMigrationSane(mapped())).not.toThrow();
  });

  it("rejects duplicate ids", () => {
    const payload = mapped();
    payload.accounts.push({ ...payload.accounts[0], name: "dup" });
    expect(() => assertMigrationSane(payload)).toThrow(/Duplicate id acc-broker/);
  });

  it("rejects duplicate tickers (Dexie &ticker unique index)", () => {
    const payload = mapped();
    payload.instruments.push({ ...payload.instruments[0], id: "inst-3" });
    expect(() => assertMigrationSane(payload)).toThrow(/Duplicate ticker/);
  });

  it("rejects orphan operation account", () => {
    const payload = mapped();
    payload.operations[1].account_id = "ghost";
    expect(() => assertMigrationSane(payload)).toThrow(/Orphan operations.account_id/);
  });

  it("rejects orphan balance snapshot account", () => {
    const payload = mapped();
    payload.balance_snapshots[0].account_id = "ghost";
    expect(() => assertMigrationSane(payload)).toThrow(/Orphan balance_snapshots.account_id/);
  });

  it("rejects orphan operation batch reference", () => {
    const payload = mapped();
    payload.operations[0].import_batch_id = "ghost";
    expect(() => assertMigrationSane(payload)).toThrow(/Orphan operations.import_batch_id/);
  });

  it("rejects orphan price instrument and batch account", () => {
    const payload = mapped();
    payload.prices[0].instrument_id = "ghost";
    expect(() => assertMigrationSane(payload)).toThrow(/Orphan prices.instrument_id/);

    const p2 = mapped();
    p2.import_batches[0].account_id = "ghost";
    expect(() => assertMigrationSane(p2)).toThrow(/Orphan import_batches.account_id/);
  });
});