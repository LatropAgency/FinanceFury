/**
 * P3 gate: prune-after-verified-upload ordering.
 * Data-loss path: pruning before a successful upload could delete the only copies.
 */
import "fake-indexeddb/auto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { GoalRecord, SnapshotMeta } from "../../db/records";
import {
  BACKUP_THROTTLE_MS,
  MAX_SNAPSHOTS,
  backupThrottled,
  buildSnapshotPayload,
  runBackup,
  scheduleVisibilityBackup,
  uniqueSnapshotName,
} from "../backup";
import { db } from "../../db/schema";

const drive = vi.hoisted(() => ({ calls: [] as string[] }));

/** Existing snapshot names — deliberately disjoint from the fixed snapshotFileName
 * mock ("capital-20261215T000000Z.enc") so the default fixture has no collision. */
function existingMetas(count: number): SnapshotMeta[] {
  return Array.from({ length: count }, (_, i) => ({
    fileId: `f${i + 1}`,
    name: `capital-202611${20 + i}T000000Z.enc`,
    modifiedTime: "2026-11-2${i}T00:00:00Z",
    schemaVersion: 1,
    createdAt: "2026-11-20T00:00:00Z",
    keyFingerprint: "",
    checksum: "",
    counts: {},
    appVersion: 1,
  }));
}

vi.mock("../../drive/api", () => ({
  snapshotFileName: vi.fn(() => "capital-20261215T000000Z.enc"),
  listSnapshots: vi.fn(async () => {
    drive.calls.push("listSnapshots");
    return existingMetas(7);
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
    db.goals.clear(),
    db.meta.clear(),
  ]);
}

function makeGoal(id: string): GoalRecord {
  const now = new Date().toISOString();
  return {
    id,
    name: `Goal ${id}`,
    type: "capital",
    amount: "1000.00",
    target_date: "2027-01-01",
    monthly_topup: "0",
    note: null,
    created_at: now,
    local_updated_at: now,
  };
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
  it("uploads first, then prunes only beyond MAX_SNAPSHOTS (fresh copy counts)", async () => {
    const result = await runBackup();

    expect(drive.calls).toContain("uploadSnapshot");
    expect(drive.calls.indexOf("uploadSnapshot")).toBeLessThan(drive.calls.indexOf("deleteFile"));
    // 7 existing + fresh copy → keep the newest MAX_SNAPSHOTS total, drop f5–f7.
    expect(deleteFile).toHaveBeenCalledTimes(3);
    expect(deleteFile).toHaveBeenCalledWith("f5");
    expect(deleteFile).toHaveBeenCalledWith("f6");
    expect(deleteFile).toHaveBeenCalledWith("f7");
    expect(result.pruned).toBe(3);
    expect(result.meta.name).toBe("capital-20261215T000000Z.enc");
    // Backup timestamp recorded only after verified upload.
    expect(await db.meta.get("lastBackupAt")).toBeTruthy();
  });

  it("never prunes when the upload fails, and records the failure in meta", async () => {
    vi.mocked(uploadSnapshot).mockRejectedValueOnce(new Error("Drive is down"));

    await expect(runBackup()).rejects.toThrow("Drive is down");

    expect(deleteFile).not.toHaveBeenCalled();
    expect(await db.meta.get("lastBackupAt")).toBeFalsy();
    expect(await db.meta.get("lastBackupErrorAt")).toBeTruthy();
    expect((await db.meta.get("lastBackupError"))?.value).toBe("Drive is down");
  });

  it("clears a recorded failure after a successful backup", async () => {
    await db.meta.put({ key: "lastBackupErrorAt", value: "2026-12-01T00:00:00Z" });
    await db.meta.put({ key: "lastBackupError", value: "Drive list failed: 503" });

    await runBackup();

    expect(await db.meta.get("lastBackupErrorAt")).toBeUndefined();
    expect(await db.meta.get("lastBackupError")).toBeUndefined();
    expect(await db.meta.get("lastBackupAt")).toBeTruthy();
  });

  it("keeps all snapshots when existing + fresh copy stay within MAX_SNAPSHOTS", async () => {
    const { listSnapshots } = await import("../../drive/api");
    vi.mocked(listSnapshots).mockImplementationOnce(async () => {
      drive.calls.push("listSnapshots");
      return existingMetas(MAX_SNAPSHOTS - 1);
    });

    const result = await runBackup();
    expect(deleteFile).not.toHaveBeenCalled();
    expect(result.pruned).toBe(0);
  });
});

describe("snapshot filename collisions", () => {
  it("suffixes the name when a file with the same name exists", async () => {
    const { listSnapshots } = await import("../../drive/api");
    vi.mocked(listSnapshots).mockImplementationOnce(async () => {
      drive.calls.push("listSnapshots");
      return [
        ...existingMetas(1),
        {
          fileId: "same",
          name: "capital-20261215T000000Z.enc", // clashes with snapshotFileName()
          modifiedTime: "2026-12-14T00:00:00Z",
          schemaVersion: 1,
          createdAt: "2026-12-14T00:00:00Z",
          keyFingerprint: "",
          checksum: "",
          counts: {},
          appVersion: 1,
        },
      ];
    });

    const result = await runBackup();
    expect(result.meta.name).toBe("capital-20261215T000000Z.enc"); // upload echo (mocked)
    expect(vi.mocked(uploadSnapshot).mock.calls[0][0].name).toBe("capital-20261215T000000Z-2.enc");
  });

  it("uniqueSnapshotName walks past multiple taken suffixes", () => {
    const base = "capital-20261215T000000Z.enc";
    expect(uniqueSnapshotName(base, ["other.enc"])).toBe(base);
    expect(uniqueSnapshotName(base, [base, `${base.slice(0, -4)}-2.enc`])).toBe(
      "capital-20261215T000000Z-3.enc",
    );
    expect(uniqueSnapshotName("noext", ["noext"])).toBe("noext-2");
  });
});

describe("snapshot payload v2", () => {
  it("includes goals and reports version 2", async () => {
    await db.goals.put(makeGoal("g1"));
    await db.accounts.clear();
    const payload = await buildSnapshotPayload();
    expect(payload.version).toBe(2);
    expect(payload.goals).toHaveLength(1);
    expect(payload.goals![0].id).toBe("g1");
    // Local caches stay out of Drive snapshots.
    expect(payload.prices).toEqual([]);
    expect(payload.fx_rates).toEqual([]);
  });

  it("uploads an empty goals array (not omitted)", async () => {
    await runBackup();
    const uploadMeta = vi.mocked(uploadSnapshot).mock.calls[0][0].meta;
    expect(uploadMeta.counts.goals).toBe(0);
    expect(uploadMeta.schemaVersion).toBe(2);
  });
});

describe("backupThrottled", () => {
  it("is false without a timestamp", () => {
    expect(backupThrottled(null, 10_000)).toBe(false);
    expect(backupThrottled(undefined, 10_000)).toBe(false);
  });

  it("is true within the throttle window and false past it", () => {
    const at = 1_000;
    const iso = new Date(at).toISOString();
    expect(backupThrottled(iso, at + BACKUP_THROTTLE_MS - 1)).toBe(true);
    expect(backupThrottled(iso, at + BACKUP_THROTTLE_MS)).toBe(false);
  });
});

describe("background backup signed-out gate", () => {
  /** Capture the visibilitychange handler so the test can await it directly
   * (the tick variant is fire-and-forget and fake timers stall its chain). */
  function stubVisibility(): { fireHidden: () => Promise<void>; stop: () => void } {
    let onHidden: (() => Promise<void>) | undefined;
    vi.stubGlobal("document", {
      visibilityState: "hidden",
      addEventListener: (_type: string, fn: (ev: Event) => void) => {
        onHidden = fn as unknown as () => Promise<void>;
      },
      removeEventListener: () => {
        onHidden = undefined;
      },
    });
    const stop = scheduleVisibilityBackup();
    return { fireHidden: () => onHidden!(), stop };
  }

  it("visibility backup skips while signed out — no upload, no error meta", async () => {
    const { fireHidden, stop } = stubVisibility();
    await fireHidden();
    stop();

    expect(uploadSnapshot).not.toHaveBeenCalled();
    expect(await db.meta.get("lastBackupErrorAt")).toBeFalsy();
  });

  it("visibility backup backs up once signed in", async () => {
    // auth.ts REFRESH_TOKEN_KEY — the only signal isSignedIn() reads.
    localStorage.setItem("capital.google.refreshToken", "tok");
    const { fireHidden, stop } = stubVisibility();
    await fireHidden();
    stop();

    expect(uploadSnapshot).toHaveBeenCalled();
    expect(await db.meta.get("lastBackupAt")).toBeTruthy();
  });
});
