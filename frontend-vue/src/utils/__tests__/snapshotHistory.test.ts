import { describe, it, expect } from "vitest";
import type { SnapshotMeta } from "@core/drive/api";
import { groupSnapshotsByDay, diffSnapshotCounts } from "../snapshotHistory";

function meta(partial: Partial<SnapshotMeta> & { createdAt: string }): SnapshotMeta {
  return {
    fileId: partial.fileId ?? partial.createdAt,
    name: "snapshot",
    modifiedTime: partial.createdAt,
    schemaVersion: 1,
    keyFingerprint: "fp",
    checksum: "cs",
    appVersion: 1,
    counts: {},
    ...partial,
  };
}

describe("groupSnapshotsByDay", () => {
  it("groups by creation day and keeps input order", () => {
    const groups = groupSnapshotsByDay([
      meta({ createdAt: "2026-12-17T09:00:00Z", size: 100 }),
      meta({ createdAt: "2026-12-16T18:30:00Z", size: 200 }),
      meta({ createdAt: "2026-12-16T09:15:00Z" }), // no size → 0
    ]);
    expect(groups.map((g) => g.day)).toEqual(["2026-12-17", "2026-12-16"]);
    expect(groups[1].metas).toHaveLength(2);
    expect(groups[1].bytes).toBe(200);
  });
});

describe("diffSnapshotCounts", () => {
  it("compares known collections, missing keys count as 0", () => {
    const rows = diffSnapshotCounts(
      { accounts: 2, operations: 4 },
      { accounts: 2, operations: 3 },
    );
    expect(rows.map((r) => r.key)).toEqual([
      "accounts",
      "instruments",
      "operations",
      "import_batches",
      "balance_snapshots",
      "goals",
    ]);
    expect(rows[0].delta).toBe(0);
    expect(rows[2]).toEqual({ key: "operations", snapshot: 4, current: 3, delta: 1 });
    expect(rows[3].snapshot).toBe(0);
    // v1 metas have no goals count → missing key counts as 0.
    expect(rows[5]).toEqual({ key: "goals", snapshot: 0, current: 0, delta: 0 });
  });
});