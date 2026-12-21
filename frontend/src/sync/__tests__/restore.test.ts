/**
 * P3 gate: restore atomicity + key-mismatch/fallback behavior.
 * Data-loss path: a failed restore must not leave a half-cleared local DB.
 */
import "fake-indexeddb/auto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type {
  AccountRecord,
  GoalRecord,
  OperationRecord,
  SnapshotPayload,
} from "../../db/records";
import { db } from "../../db/schema";
import {
  generateKey,
  storeKey,
  storedKeyFingerprint,
  encryptSnapshot,
  type EncryptedBlob,
} from "../../crypto/snapshotCrypto";
import { restoreLatest, restoreSpecific, KeyMismatchError } from "../restore";
import { snapshotAad } from "../backup";
import type { SnapshotMeta } from "../../drive/api";

const drive = vi.hoisted(() => ({
  metas: [] as SnapshotMeta[],
  blobs: new Map<string, string>(),
}));

vi.mock("../../drive/api", () => ({
  listSnapshots: vi.fn(async () => drive.metas),
  downloadSnapshot: vi.fn(async (meta: SnapshotMeta) => {
    const blob = drive.blobs.get(meta.fileId);
    if (!blob) throw new Error(`no blob for ${meta.fileId}`);
    return blob;
  }),
}));

let keyB64 = "";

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

function makeAccount(id: string): AccountRecord {
  const now = new Date().toISOString();
  return {
    id,
    name: `Account ${id}`,
    kind: "broker",
    currency: "RUB",
    include_in_capital: true,
    haircut_pct: "0",
    note: null,
    formula: null,
    parent_id: null,
    created_at: now,
    local_updated_at: now,
  };
}

function makeOperation(id: string, accountId: string): OperationRecord {
  const now = new Date().toISOString();
  return {
    id,
    account_id: accountId,
    op_date: "2026-12-01",
    op_time: null,
    seq: 1,
    type: "deposit",
    instrument_id: null,
    quantity: null,
    price: null,
    amount: "100.00",
    currency: "RUB",
    dividend_gross: null,
    tax: null,
    comment: null,
    source: "manual",
    source_hash: null,
    import_batch_id: null,
    created_at: now,
    local_updated_at: now,
  };
}

/** Legacy v1 envelope — no `goals` key at all (that is the version-gate case). */
function makePayload(accounts: AccountRecord[], operations: OperationRecord[]): SnapshotPayload {
  return {
    version: 1,
    updated_at: "2026-12-15T00:00:00Z",
    accounts,
    instruments: [],
    operations,
    import_batches: [],
    prices: [],
    fx_rates: [],
    balance_snapshots: [],
  };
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

/** Current v2 envelope: goals array present. */
function makeV2Payload(base: SnapshotPayload, goals: GoalRecord[]): SnapshotPayload {
  return { ...base, version: 2, goals };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Encrypt a payload and register it as a Drive snapshot the mocked API can serve. */
async function registerSnapshot(
  fileId: string,
  name: string,
  payload: SnapshotPayload,
  opts: { fingerprintOverride?: string; corrupt?: boolean } = {},
): Promise<SnapshotMeta> {
  const plaintext = JSON.stringify(payload);
  const blob: EncryptedBlob = await encryptSnapshot(plaintext, snapshotAad(name, payload.updated_at), keyB64);
  drive.blobs.set(
    fileId,
    opts.corrupt ? JSON.stringify({ ...blob, ciphertextB64: btoa("tampered") }) : JSON.stringify(blob),
  );
  return {
    fileId,
    name,
    modifiedTime: payload.updated_at,
    schemaVersion: 1,
    createdAt: payload.updated_at,
    keyFingerprint: opts.fingerprintOverride ?? storedKeyFingerprint() ?? "",
    checksum: await sha256Hex(plaintext),
    counts: {
      accounts: payload.accounts.length,
      operations: payload.operations.length,
    },
    appVersion: 1,
  };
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

beforeEach(async () => {
  vi.clearAllMocks();
  drive.metas.length = 0;
  drive.blobs.clear();
  stubLocalStorage();
  const key = await generateKey();
  keyB64 = key.keyB64;
  await storeKey(keyB64);
  await clearDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("restoreLatest", () => {
  it("restores a valid snapshot and replaces local data", async () => {
    await db.accounts.bulkPut([makeAccount("old1"), makeAccount("old2")]);
    await db.operations.bulkPut([makeOperation("o1", "old1"), makeOperation("o2", "old1"), makeOperation("o3", "old2")]);

    const meta = await registerSnapshot(
      "s-new",
      "capital-20261215T000000Z.enc",
      makePayload([makeAccount("new1")], [makeOperation("n1", "new1"), makeOperation("n2", "new1")]),
    );
    drive.metas.push(meta);

    const result = await restoreLatest();
    expect(result).not.toBeNull();
    expect(result!.meta.fileId).toBe("s-new");
    expect(result!.counts.accounts).toBe(1);
    expect(result!.counts.operations).toBe(2);
    expect(await db.accounts.count()).toBe(1);
    expect(await db.operations.count()).toBe(2);
    expect(await db.meta.get("lastRestoreAt")).toBeTruthy();
  });

  it("leaves local data untouched when the commit fails mid-transaction (atomicity)", async () => {
    await db.accounts.bulkPut([makeAccount("old1"), makeAccount("old2")]);
    await db.operations.bulkPut([makeOperation("o1", "old1"), makeOperation("o2", "old1"), makeOperation("o3", "old2")]);

    const meta = await registerSnapshot(
      "s-new",
      "capital-20261215T000000Z.enc",
      makePayload([makeAccount("new1")], [makeOperation("n1", "new1")]),
    );
    drive.metas.push(meta);

    // Fail after the clears ran → the whole rw transaction must roll back.
    vi.spyOn(db.operations, "bulkPut").mockRejectedValueOnce(new Error("disk full"));

    const result = await restoreLatest(); // commit error is swallowed → no usable snapshot left
    expect(result).toBeNull();

    // Nothing was lost: original rows survive, no partial restore, no lastRestoreAt.
    expect(await db.accounts.count()).toBe(2);
    expect(await db.operations.count()).toBe(3);
    expect(await db.accounts.get("old1")).toBeTruthy();
    expect(await db.accounts.get("old2")).toBeTruthy();
    expect(await db.accounts.get("new1")).toBeUndefined();
    expect(await db.meta.get("lastRestoreAt")).toBeFalsy();
  });

  it("rethrows KeyMismatchError instead of falling back", async () => {
    const meta = await registerSnapshot("s-other", "capital-20261215T000000Z.enc", makePayload([], []), {
      fingerprintOverride: "ffffffffffffffff",
    });
    drive.metas.push(meta);

    await expect(restoreLatest()).rejects.toThrow(KeyMismatchError);
  });

  it("falls back to an older snapshot when the newest one cannot be decrypted", async () => {
    const good = await registerSnapshot(
      "s-old",
      "capital-20261201T000000Z.enc",
      makePayload([makeAccount("old-good")], [makeOperation("og1", "old-good")]),
    );
    const corrupt = await registerSnapshot(
      "s-new",
      "capital-20261215T000000Z.enc",
      makePayload([makeAccount("bad")], []),
      { corrupt: true },
    );
    // Newest first, as Drive lists them.
    drive.metas.push(corrupt, good);

    const result = await restoreLatest();
    expect(result).not.toBeNull();
    expect(result!.meta.fileId).toBe("s-old");
    expect(await db.accounts.count()).toBe(1);
    expect(await db.accounts.get("old-good")).toBeTruthy();
  });

  it("returns null when there are no snapshots", async () => {
    expect(await restoreLatest()).toBeNull();
  });
});

describe("goals version gate", () => {
  it("replaces local goals when the snapshot is v2", async () => {
    await db.goals.bulkPut([makeGoal("old-goal")]);

    const meta = await registerSnapshot(
      "s-v2",
      "capital-20261215T000000Z.enc",
      makeV2Payload(makePayload([makeAccount("a1")], []), [makeGoal("new-goal")]),
    );
    drive.metas.push(meta);

    const result = await restoreLatest();
    expect(result).not.toBeNull();
    expect(result!.counts.goals).toBe(1);
    expect(await db.goals.count()).toBe(1);
    expect(await db.goals.get("old-goal")).toBeUndefined();
    expect(await db.goals.get("new-goal")).toBeTruthy();
  });

  it("leaves local goals untouched when the snapshot is legacy v1", async () => {
    await db.goals.bulkPut([makeGoal("keep-me")]);

    const meta = await registerSnapshot(
      "s-v1",
      "capital-20261201T000000Z.enc",
      makePayload([makeAccount("a1")], []),
    );
    drive.metas.push(meta);

    const result = await restoreLatest();
    expect(result).not.toBeNull();
    expect(result!.counts.goals).toBeUndefined();
    expect(await db.goals.get("keep-me")).toBeTruthy();
  });

  it("falls back past a v2 snapshot whose goals collection is malformed", async () => {
    const good = await registerSnapshot(
      "s-old",
      "capital-20261201T000000Z.enc",
      makePayload([makeAccount("old-good")], []),
    );
    const bad = await registerSnapshot(
      "s-bad",
      "capital-20261215T000000Z.enc",
      { ...makePayload([makeAccount("bad")], []), version: 2, goals: "nope" as unknown as GoalRecord[] },
    );
    drive.metas.push(bad, good);

    const result = await restoreLatest();
    expect(result).not.toBeNull();
    expect(result!.meta.fileId).toBe("s-old");
    expect(await db.accounts.get("old-good")).toBeTruthy();
  });
});

describe("restoreSpecific", () => {
  it("commits the chosen snapshot", async () => {
    const meta = await registerSnapshot(
      "s-picked",
      "capital-20261210T000000Z.enc",
      makePayload([makeAccount("p1")], [makeOperation("p1o1", "p1")]),
    );

    const result = await restoreSpecific(meta);
    expect(result.meta.fileId).toBe("s-picked");
    expect(await db.accounts.count()).toBe(1);
    expect(await db.operations.count()).toBe(1);
  });

  it("surfaces the commit failure to the caller", async () => {
    const meta = await registerSnapshot("s-picked", "capital-20261210T000000Z.enc", makePayload([], []));
    vi.spyOn(db.accounts, "bulkPut").mockRejectedValueOnce(new Error("disk full"));

    await expect(restoreSpecific(meta)).rejects.toThrow("disk full");
  });
});
