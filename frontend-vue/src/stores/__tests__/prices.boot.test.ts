/**
 * Boot auto-refresh: quotes and CBR rates are throttled independently and
 * each timestamp is stamped only on success — a CBR success must not suppress
 * a retry of failed quotes (and vice versa).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

const runQuoteRefresh = vi.fn();
const fetchCbrDaily = vi.fn();

vi.mock("@/quotes/engine", () => ({
  runQuoteRefresh: (...args: unknown[]) => runQuoteRefresh(...args),
}));
vi.mock("@/quotes/cbr", () => ({
  fetchCbrDaily: () => fetchCbrDaily(),
}));

import { db, getMeta } from "@core/db/schema";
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
