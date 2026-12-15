/**
 * P3 gate: prune-after-verified-upload ordering.
 * Data-loss path: pruning before a successful upload could delete the only copies.
 */
import "fake-indexeddb/auto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SnapshotMeta } from "../../drive/api";
import { runBackup, MAX_SNAPSHOTS } from "../backup";
import { db } from "../../db/schema";

const drive = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("../../drive/api", () => ({
  snapshotFileName: vi.fn(() => "capital-20261215T000000Z.enc"),
  listSnapshots: vi.fn(async () => {
    drive.calls.push("listSnapshots");
    return Array.from({ length: 7 }, (_, i) => ({
      fileId: `f${i + 1}`,
      name: `capital-2026121${i}T000000Z.enc`,
      modifiedTime: "2026-12-15T00:00:00Z",
      schemaVersion: 1,
      createdAt: "2026-12-15T00:00:00Z",
      keyFingerprint: "",
      checksum: "",
      counts: {},
      appVersion: 1,
    })) satisfies SnapshotMeta[];
  }),
  uploadSnapshot: vi.fn(async () => {
    drive.calls.push("uploadSnapshot");
    return {
      fileId: "new1",
      name: "capital-20261215T000000Z.enc",
      modifiedTime: "2026-12-15T00:00:00Z",
      schemaVersion: 1,
      createdAt: "2026-12-15T00:00:00Z",
      keyFingerprint: "",
      checksum: "",
      counts: {},
      appVersion: 1,
    } satisfies SnapshotMeta;
  }),
  deleteFile: vi.fn(async (_fileId: string) => {
    drive.calls.push("deleteFile");
  }),
}));

function stubLocalStorage(): void {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  });
}

async function clearDb(): Promise<void> {
  await Promise.all([
    db.accounts.clear(),
    db.instruments.clear(),
    db.operations.clear(),
    db.import_batches.clear(),
    db.prices.clear(),
    db.fx_rates.clear(),
    db.balance_snapshots.clear(),
    db.meta.clear(),
  ]);
}

const { uploadSnapshot, deleteFile } = await import("../../drive/api");

beforeEach(async () => {
  vi.clearAllMocks();
  drive.calls.length = 0;
  stubLocalStorage();
  await clearDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runBackup prune ordering", () => {
  it("uploads first, then prunes only beyond MAX_SNAPSHOTS (newest kept)", async () => {
    const result = await runBackup();

    // listSnapshots (post-upload) must come after uploadSnapshot.
    expect(drive.calls).toContain("uploadSnapshot");
    expect(drive.calls.indexOf("uploadSnapshot")).toBeLessThan(drive.calls.indexOf("deleteFile"));
    // 7 existing, newest-first → keep the newest MAX_SNAPSHOTS, drop the 2 oldest (f6, f7).
    expect(deleteFile).toHaveBeenCalledTimes(2);
    expect(deleteFile).toHaveBeenCalledWith("f6");
    expect(deleteFile).toHaveBeenCalledWith("f7");
    expect(result.pruned).toBe(2);
    expect(result.meta.name).toBe("capital-20261215T000000Z.enc");
    // Backup timestamp recorded only after verified upload.
    expect(await db.meta.get("lastBackupAt")).toBeTruthy();
  });

  it("never prunes when the upload fails", async () => {
    vi.mocked(uploadSnapshot).mockRejectedValueOnce(new Error("Drive is down"));

    await expect(runBackup()).rejects.toThrow("Drive is down");

    expect(deleteFile).not.toHaveBeenCalled();
    expect(await db.meta.get("lastBackupAt")).toBeFalsy();
  });

  it("keeps all snapshots when the count is within MAX_SNAPSHOTS", async () => {
    vi.mocked(uploadSnapshot);
    const { listSnapshots } = await import("../../drive/api");
    vi.mocked(listSnapshots).mockImplementationOnce(async () => {
      drive.calls.push("listSnapshots");
      return Array.from({ length: MAX_SNAPSHOTS }, (_, i) => ({
        fileId: `f${i + 1}`,
        name: `capital-2026121${i}T000000Z.enc`,
        modifiedTime: "2026-12-15T00:00:00Z",
        schemaVersion: 1,
        createdAt: "2026-12-15T00:00:00Z",
        keyFingerprint: "",
        checksum: "",
        counts: {},
        appVersion: 1,
      })) satisfies SnapshotMeta[];
    });

    const result = await runBackup();
    expect(deleteFile).not.toHaveBeenCalled();
    expect(result.pruned).toBe(0);
  });
});
