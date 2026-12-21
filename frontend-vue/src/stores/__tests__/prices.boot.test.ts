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
vi.mock("@/quotes/cbr", () => ({
  fetchCbrDaily: () => fetchCbrDaily(),
}));

import { db, getMeta } from "@core/db/schema";
import { useDataStore } from "@/stores/data";
import { usePricesStore } from "@/stores/prices";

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

  /** Seed a leaf broker account + SBER instrument + a buy op on 2020-01-15,
   *  then load the data store so quoteTargets/collectCapitalEventDates see it. */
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
      op_date: "2020-01-15",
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
        history: { columns: ["TRADEDATE", "CLOSE"], data: [["2020-01-16", 300], ["2020-01-17", 301]] },
      });
    }) as typeof fetch;
    const prices = usePricesStore();

    await prices.autoRefreshOnBoot();
    expect(fetches).toBe(1); // one MOEX history request, single page
    expect(prices.backfillResult?.backfilled).toBe(2);
    expect(prices.backfillResult?.errors).toEqual([]);
    expect((await db.prices.toArray()).map((r) => r.id).sort()).toEqual([
      "moex:test-inst:SBER:2020-01-16",
      "moex:test-inst:SBER:2020-01-17",
    ]);

    // Earliest row (2020-01-16) reaches the window start within tolerance →
    // covered → no fetch on the next boot.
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
