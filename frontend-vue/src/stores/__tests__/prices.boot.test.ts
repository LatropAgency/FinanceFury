/**
 * Boot auto-refresh: quotes and CBR rates are throttled independently and
 * each timestamp is stamped only on success — a CBR success must not suppress
 * a retry of failed quotes (and vice versa). Plus the price-history backfill
 * that runs last: it fills the capital window and is idempotent via its
 * row-coverage gate.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

const runQuoteRefresh = vi.fn();
const fetchCbrDaily = vi.fn();

// The real engine exports stay available (the backfill path needs
// routeTickers/isCurrencyTicker); only runQuoteRefresh is mocked so the quote
// tests never hit the network.
vi.mock("@/quotes/engine", async () => {
  const actual = await vi.importActual<typeof import("@/quotes/engine")>("@/quotes/engine");
  return { ...actual, runQuoteRefresh: (...args: unknown[]) => runQuoteRefresh(...args) };
});
// importActual keeps parseCbrDaily real — the FX-archive boot path parses
// archive XML through it (only fetchCbrDaily is stubbed).
vi.mock("@/quotes/cbr", async () => {
  const actual = await vi.importActual<typeof import("@/quotes/cbr")>("@/quotes/cbr");
  return { ...actual, fetchCbrDaily: () => fetchCbrDaily() };
});

import { db, getMeta } from "@core/db/schema";
import { useDataStore } from "@/stores/data";
import { usePricesStore } from "@/stores/prices";
import { runtimeProxy } from "@/quotes/proxy";
import { FX_ARCHIVE_CHUNK_SIZE } from "@/quotes/fxArchive";
import { shiftIsoDays, todayIso } from "@/utils/dates";

const quoteOk = { records: [], changes: {}, fetched: 1, errors: [] };
const quoteFail = { records: [], changes: {}, fetched: 0, errors: ["MOEX: TLS failed"] };
const cbrOk = {
  daily: { date: "2026-12-19", rates: [{ currency: "USD", rub_per_unit: "80" }] },
  error: null,
};
const cbrFail = { daily: null, error: "CBR: offline" };

beforeEach(async () => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  await db.meta.clear();
  await db.accounts.clear();
  await db.instruments.clear();
  await db.operations.clear();
  await db.prices.clear();
});

describe("boot auto-refresh", () => {
  it("syncs CBR rates at boot and throttles the next boot", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(fetchCbrDaily).toHaveBeenCalledTimes(1);
    expect(await getMeta("lastCbrAutoSyncAt")).toBeTruthy();
    expect(prices.cbrResult?.synced).toBe(1);

    await prices.autoRefreshOnBoot();
    expect(runQuoteRefresh).toHaveBeenCalledTimes(1);
    expect(fetchCbrDaily).toHaveBeenCalledTimes(1);
  });

  it("retries failed quotes even when CBR succeeded (separate stamps)", async () => {
    runQuoteRefresh.mockResolvedValue(quoteFail);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(await getMeta("lastQuoteAutoRefreshAt")).toBeFalsy();
    expect(await getMeta("lastCbrAutoSyncAt")).toBeTruthy();

    await prices.autoRefreshOnBoot();
    expect(runQuoteRefresh).toHaveBeenCalledTimes(2);
    expect(fetchCbrDaily).toHaveBeenCalledTimes(1);
  });

  it("runs the CBR sync even while a quote refresh is in flight", async () => {
    let release!: (value: typeof quoteOk) => void;
    runQuoteRefresh.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    fetchCbrDaily.mockResolvedValue(cbrOk);
    const prices = usePricesStore();

    const inflight = prices.refreshQuotes();
    await prices.autoRefreshOnBoot();
    expect(fetchCbrDaily).toHaveBeenCalledTimes(1);

    release(quoteOk);
    await inflight;
  });

  it("retries failed CBR sync even when quotes succeeded", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrFail);
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(await getMeta("lastQuoteAutoRefreshAt")).toBeTruthy();
    expect(await getMeta("lastCbrAutoSyncAt")).toBeFalsy();
    expect(prices.cbrResult?.errors).toEqual(["CBR: offline"]);

    await prices.autoRefreshOnBoot();
    expect(runQuoteRefresh).toHaveBeenCalledTimes(1);
    expect(fetchCbrDaily).toHaveBeenCalledTimes(2);
  });
});

describe("boot price backfill", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const jsonResponse = (body: unknown): Response =>
    ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

  /** Seed a leaf broker account + SBER instrument + a buy op 3 days ago,
   *  then load the data store so quoteTargets/collectCapitalEventDates see it.
   *  The window is recent so a 2-day stub history satisfies both coverage
   *  gates (head within tolerance of the start, tail within today − tolerance). */
  async function seedCapitalWindow(): Promise<void> {
    const ts = "2026-01-01T00:00:00Z";
    await db.accounts.put({
      id: "test-acc",
      name: "Broker",
      kind: "broker",
      currency: "RUB",
      include_in_capital: true,
      haircut_pct: "0",
      note: null,
      formula: null,
      parent_id: null,
      created_at: ts,
      local_updated_at: ts,
    });
    await db.instruments.put({
      id: "test-inst",
      ticker: "SBER",
      name: null,
      short_name: null,
      lat_name: null,
      issue_name: null,
      isin: null,
      reg_number: null,
      type_name: null,
      sec_type: null,
      face_value: null,
      list_level: null,
      mic: null,
      sector: null,
      country: null,
      currency: "RUB",
      aliases: [],
      moex_updated_at: null,
      created_at: ts,
      local_updated_at: ts,
    });
    await db.operations.put({
      id: "test-op",
      account_id: "test-acc",
      op_date: shiftIsoDays(todayIso(), -3),
      op_time: null,
      seq: 1,
      type: "buy",
      instrument_id: "test-inst",
      quantity: "1",
      price: "100",
      amount: "100",
      currency: "RUB",
      dividend_gross: null,
      tax: null,
      comment: null,
      source: "manual",
      source_hash: null,
      import_batch_id: null,
      created_at: ts,
      local_updated_at: ts,
    });
    await useDataStore().loadAll();
  }

  it("fills the history window at boot; the next boot plans nothing (coverage gate)", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    await seedCapitalWindow();
    let fetches = 0;
    globalThis.fetch = (async () => {
      fetches += 1;
      return jsonResponse({
        history: {
          columns: ["TRADEDATE", "CLOSE"],
          data: [
            [shiftIsoDays(todayIso(), -2), 300],
            [shiftIsoDays(todayIso(), -1), 301],
          ],
        },
      });
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(fetches).toBe(1); // one MOEX history request, single page
    expect(prices.backfillResult?.backfilled).toBe(2);
    expect(prices.backfillResult?.errors).toEqual([]);
    expect((await db.prices.toArray()).map((r) => r.id).sort()).toEqual([
      `moex:test-inst:SBER:${shiftIsoDays(todayIso(), -2)}`,
      `moex:test-inst:SBER:${shiftIsoDays(todayIso(), -1)}`,
    ]);

    // Earliest row reaches the window start within tolerance AND the latest
    // non-today row reaches today − tolerance → both gates covered → no fetch
    // on the next boot.
    await prices.autoRefreshOnBoot();
    expect(fetches).toBe(1);
  });

  it("surfaces a failed history fetch and writes nothing", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    await seedCapitalWindow();
    globalThis.fetch = (async () =>
      ({ ok: false, status: 500, json: async () => ({}) }) as unknown as Response) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(prices.backfillResult?.backfilled).toBe(0);
    expect(prices.backfillResult?.errors[0]).toMatch(/MOEX SBER/);
    expect(await db.prices.count()).toBe(0); // no partial rows persisted
  });
});

describe("boot FX history archive", () => {
  const originalFetch = globalThis.fetch;
  beforeEach(async () => {
    await db.fx_rates.clear(); // daily sync writes cbr rows; keep tests isolated
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    runtimeProxy.value = "";
  });

  /** Seed a leaf broker account + a buy op `daysAgo` days ago (no instrument →
   * the price backfill plans nothing; the capital window spans [op_date, today]). */
  async function seedWindow(currency: string, daysAgo = 3): Promise<void> {
    const ts = "2026-01-01T00:00:00Z";
    await db.accounts.put({
      id: "test-acc",
      name: "Broker",
      kind: "broker",
      currency,
      include_in_capital: true,
      haircut_pct: "0",
      note: null,
      formula: null,
      parent_id: null,
      created_at: ts,
      local_updated_at: ts,
    });
    await db.operations.put({
      id: "test-op",
      account_id: "test-acc",
      op_date: shiftIsoDays(todayIso(), -daysAgo),
      op_time: null,
      seq: 1,
      type: "buy",
      instrument_id: "test-inst",
      quantity: "1",
      price: "100",
      amount: "100",
      currency,
      dividend_gross: null,
      tax: null,
      comment: null,
      source: "manual",
      source_hash: null,
      import_batch_id: null,
      created_at: ts,
      local_updated_at: ts,
    });
    await useDataStore().loadAll();
  }

  /** Echo the requested date_req as the block date (no holiday fallback). */
  function archiveResponse(dateReq: string): Response {
    const xml =
      `<ValCurs Date="${dateReq}" name="English Rate"><Valute><ID>X</ID>` +
      `<NumeralCode>840</NumeralCode><CharCode>USD</CharCode><Nominal>1</Nominal>` +
      `<Name>US Dollar</Name><Value>83</Value><VunitRate>83</VunitRate></Valute></ValCurs>`;
    const bytes = new TextEncoder().encode(xml); // ASCII → windows-1251-safe
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer } as unknown as Response;
  }

  it("fetches missing archive dates at boot; the next boot plans nothing", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    runtimeProxy.value = "/quotes";
    await seedWindow("USD");
    let archiveFetches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      archiveFetches += 1;
      const url = String(input);
      return archiveResponse(url.slice(url.indexOf("date_req=") + "date_req=".length));
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(archiveFetches).toBeGreaterThan(0);
    expect(prices.fxHistoryResult?.errors).toEqual([]);
    const rows = await db.fx_rates.toArray();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.source === "cbr")).toBe(true);
    expect(rows.some((r) => r.id.startsWith("cbr-USD-") && r.currency === "USD")).toBe(true);

    // Row-coverage gate: every planned date now has a row → the next boot
    // fetches nothing new (quotes/CBR are meta-throttled on top of that).
    const after = archiveFetches;
    await prices.autoRefreshOnBoot();
    expect(archiveFetches).toBe(after);
  });

  it("skips the archive entirely for RUB-only data even with a proxy set", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    runtimeProxy.value = "/quotes"; // proxy present, but no conversion ever happens
    await seedWindow("RUB");
    globalThis.fetch = (async () => {
      throw new Error("archive must not be fetched for RUB-only data");
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(prices.fxHistoryResult).toBeNull(); // never ran
  });

  it("iterates multiple chunks and persists every date when the archive is up", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    runtimeProxy.value = "/quotes";
    await seedWindow("USD", 30); // ~20+ planned dates → several chunks
    let archiveFetches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      archiveFetches += 1;
      const url = String(input);
      return archiveResponse(url.slice(url.indexOf("date_req=") + "date_req=".length));
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(archiveFetches).toBeGreaterThan(FX_ARCHIVE_CHUNK_SIZE); // ≥ 2 chunks ran
    expect(prices.fxHistoryResult?.errors).toEqual([]);
    // Echo stub → every planned date returns its own block: one row per fetch.
    expect(prices.fxHistoryResult?.fetched).toBe(archiveFetches);
    expect(prices.fxHistoryStatus).toBe("done");
  });

  it("aborts after one fully-failed chunk when the archive is down", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    runtimeProxy.value = "/quotes";
    await seedWindow("USD", 30); // plans far more than one chunk
    let archiveFetches = 0;
    globalThis.fetch = (async () => {
      archiveFetches += 1;
      throw new Error("network down");
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(archiveFetches).toBe(FX_ARCHIVE_CHUNK_SIZE); // first chunk fails → abort
    expect(prices.fxHistoryResult?.fetched).toBe(0); // nothing persisted
    expect(prices.fxHistoryResult?.errors.length).toBeGreaterThan(0); // surfaced
    expect(prices.fxHistoryStatus).toBe("done");
  });

  it("keeps recent dates when the old end of the window is rejected", async () => {
    runQuoteRefresh.mockResolvedValue(quoteOk);
    fetchCbrDaily.mockResolvedValue(cbrOk);
    runtimeProxy.value = "/quotes";
    await seedWindow("USD", 30);
    const cutoff = shiftIsoDays(todayIso(), -20);
    let archiveFetches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      archiveFetches += 1;
      const url = String(input);
      const dateReq = url.slice(url.indexOf("date_req=") + "date_req=".length);
      const [dd, mm, yyyy] = dateReq.split(".");
      if (`${yyyy}-${mm}-${dd}` < cutoff) throw new Error("archive does not cover old dates");
      return archiveResponse(dateReq);
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    // Oldest-first iteration would abort on the old chunk before collecting
    // anything (fetched === 0); newest-first persists the recent rows even
    // though the old tail fails — only dates ≥ cutoff can succeed in this stub,
    // so fetched > 0 pins "recent dates survive an old-end rejection".
    expect(prices.fxHistoryResult?.fetched).toBeGreaterThan(0);
    expect(prices.fxHistoryResult?.errors.length).toBeGreaterThan(0); // old-end surfaced
  });
});
