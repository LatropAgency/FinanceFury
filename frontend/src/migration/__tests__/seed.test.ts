/**
 * DB-level tests for migration/seed.ts (Dexie over fake-indexeddb).
 * fetch is stubbed; verifies seeding incl. prices/fx caches (restore never
 * touches those) and meta stamps.
 */
import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { db } from "../../db/schema";
import { migrateFromBackend } from "../seed";
import { fixtureExport, fixtureBatches } from "./fixtures";

const USER_TABLES = [
  db.accounts,
  db.instruments,
  db.operations,
  db.import_batches,
  db.prices,
  db.fx_rates,
  db.balance_snapshots,
  db.meta,
] as const;

async function clearDb(): Promise<void> {
  await Promise.all(USER_TABLES.map((t) => t.clear()));
}

interface FakeFetchCall {
  url: string;
  headers: Record<string, string>;
}

function stubFetch(calls: FakeFetchCall[], exportStatus = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      const isImports = url.endsWith("/api/imports");
      if (isImports || url.endsWith("/api/sync/export")) {
        if (exportStatus !== 200) {
          return new Response("error", { status: exportStatus });
        }
        const body = isImports ? fixtureBatches() : fixtureExport();
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    }),
  );
}

beforeEach(async () => {
  await clearDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("migrateFromBackend", () => {
  it("fetches same-origin endpoints by default and returns counts", async () => {
    const calls: FakeFetchCall[] = [];
    stubFetch(calls);

    const result = await migrateFromBackend();

    expect(calls.map((c) => c.url)).toEqual(["/api/sync/export", "/api/imports"]);
    expect(result.counts).toEqual({
      accounts: 2,
      instruments: 2,
      operations: 2,
      import_batches: 2,
      prices: 1,
      fx_rates: 1,
      balance_snapshots: 1,
      goals: 0,
    });
    expect(result.updated_at).toBe("2026-12-10T09:22:05.239Z");
  });

  it("seeds all collections incl. prices/fx local caches", async () => {
    stubFetch([]);
    await migrateFromBackend();

    expect(await db.accounts.count()).toBe(2);
    expect(await db.instruments.count()).toBe(2);
    expect(await db.operations.count()).toBe(2);
    expect(await db.import_batches.count()).toBe(2);
    expect(await db.prices.count()).toBe(1);
    expect(await db.fx_rates.count()).toBe(1);
    expect(await db.balance_snapshots.count()).toBe(1);

    const price = await db.prices.get("price-1");
    expect(price?.price).toBe("309.20000000");
    const inst = await db.instruments.get("inst-1");
    expect(inst?.list_level).toBe("2");
    expect(inst?.aliases).toEqual(["SBERM"]);
  });

  it("stores NULL batch account_id and keeps it queryable", async () => {
    stubFetch([]);
    await migrateFromBackend();

    const orphan = await db.import_batches.get("batch-2");
    expect(orphan?.account_id).toBeNull();
    expect(orphan?.errors).toEqual(["row 3: [<class 'decimal.ConversionSyntax'>]"]);
    const byAccount = await db.import_batches.where("account_id").equals("acc-broker").toArray();
    expect(byAccount.map((b) => b.id)).toEqual(["batch-1"]);
  });

  it("stamps migration meta keys", async () => {
    stubFetch([]);
    await migrateFromBackend();

    const at = await db.meta.get("lastMigrationAt");
    expect(at?.value).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const src = await db.meta.get("migrationSourceUpdatedAt");
    expect(src?.value).toBe("2026-12-10T09:22:05.239Z");
  });

  it("passes baseUrl prefix and x-api-key header when provided", async () => {
    const calls: FakeFetchCall[] = [];
    stubFetch(calls);

    await migrateFromBackend({ baseUrl: "http://localhost:8000/", apiKey: "secret" });

    expect(calls.map((c) => c.url)).toEqual([
      "http://localhost:8000/api/sync/export",
      "http://localhost:8000/api/imports",
    ]);
    expect(calls[0].headers["x-api-key"]).toBe("secret");
  });

  it("throws on non-OK HTTP responses", async () => {
    stubFetch([], 401);
    await expect(migrateFromBackend({ apiKey: "wrong" })).rejects.toThrow(/HTTP 401/);
  });

  it("throws a clear error on invalid JSON bodies (e.g. HTML proxy error page)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>proxy error</html>", { status: 200 })));
    await expect(migrateFromBackend()).rejects.toThrow(/invalid JSON body/);
  });

  it("rejects a non-array /api/imports payload before committing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/imports")) {
          return new Response(JSON.stringify({ items: [] }), { status: 200 });
        }
        return new Response(JSON.stringify(fixtureExport()), { status: 200 });
      }),
    );
    await expect(migrateFromBackend()).rejects.toThrow(/not a JSON array/);
    expect(await db.accounts.count()).toBe(0);
  });

  it("rejects an export envelope missing a collection before committing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/imports")) {
          return new Response(JSON.stringify(fixtureBatches()), { status: 200 });
        }
        const broken = fixtureExport() as unknown as Record<string, unknown>;
        delete broken.prices;
        return new Response(JSON.stringify(broken), { status: 200 });
      }),
    );
    await expect(migrateFromBackend()).rejects.toThrow(/missing collection "prices"/);
    expect(await db.accounts.count()).toBe(0);
  });

  it("throws on malformed FK data instead of committing", async () => {
    const calls: FakeFetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push({ url, headers: {} });
        if (url.endsWith("/api/imports")) {
          return new Response(JSON.stringify(fixtureBatches()), { status: 200 });
        }
        // break FK: balance snapshot references a missing account
        const broken = fixtureExport();
        broken.balance_snapshots[0].account_id = "ghost";
        return new Response(JSON.stringify(broken), { status: 200 });
      }),
    );

    await expect(migrateFromBackend()).rejects.toThrow(/Orphan balance_snapshots.account_id/);
    expect(await db.accounts.count()).toBe(0); // nothing committed
  });
});