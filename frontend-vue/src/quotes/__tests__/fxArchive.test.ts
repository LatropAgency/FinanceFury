/**
 * FX archive planner, currency gate, and archive client — pure logic plus the
 * proxy-routed fetch (stubbed fetch; runtime proxy set per test).
 */
import { afterEach, describe, expect, it } from "vitest";
import type { AccountRecord } from "@core/db/records";
import type { ReadData } from "@core/domain/readData";
import {
  FX_ARCHIVE_CHUNK_SIZE,
  fetchCbrArchiveDate,
  planFxHistory,
  requiredFxCurrencies,
} from "../fxArchive";
import { runtimeProxy } from "../proxy";

function account(partial: Partial<AccountRecord> & Pick<AccountRecord, "id" | "currency">): AccountRecord {
  return {
    name: partial.id,
    kind: "broker",
    include_in_capital: true,
    haircut_pct: "0",
    note: null,
    formula: null,
    parent_id: null,
    created_at: "2024-01-01",
    local_updated_at: "2024-01-01",
    ...partial,
  };
}

function data(accounts: readonly AccountRecord[]): ReadData {
  return { accounts, instruments: [], operations: [], prices: [], fxRates: [], balances: [] };
}

describe("planFxHistory", () => {
  it("requests Tue–Sat only, skipping Sun/Mon (no blocks exist there)", () => {
    // 2026-12-21 is a Monday, 2026-12-27 a Sunday → both skipped.
    expect(planFxHistory(new Set(), "2026-12-21", "2026-12-27")).toEqual([
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
    ]);
  });

  it("skips dates that already carry a cached row", () => {
    const covered = new Set(["2026-12-22", "2026-12-24"]);
    expect(planFxHistory(covered, "2026-12-21", "2026-12-27")).toEqual([
      "2026-12-23",
      "2026-12-25",
      "2026-12-26",
    ]);
  });

  it("returns [] for an inverted window and a single Tue day", () => {
    expect(planFxHistory(new Set(), "2026-12-27", "2026-12-21")).toEqual([]);
    expect(planFxHistory(new Set(), "2026-12-22", "2026-12-22")).toEqual(["2026-12-22"]);
  });
});

describe("requiredFxCurrencies", () => {
  it("is empty for RUB-only data (no conversion ever happens)", () => {
    expect(requiredFxCurrencies(data([account({ id: "a", currency: "RUB" })]), "RUB")).toEqual([]);
  });

  it("collects non-RUB account currencies and the display currency", () => {
    const d = data([
      account({ id: "a", currency: "RUB" }),
      account({ id: "b", currency: "USD" }),
      account({ id: "c", currency: "EUR" }),
    ]);
    expect(requiredFxCurrencies(d, "RUB")).toEqual(["EUR", "USD"]);
    // Display EUR with RUB accounts → the RUB→EUR leg needs EUR.
    expect(requiredFxCurrencies(d, "EUR")).toEqual(["EUR", "USD"]);
  });

  it("skips identity conversions (account currency = display)", () => {
    const d = data([account({ id: "a", currency: "USD" })]);
    expect(requiredFxCurrencies(d, "USD")).toEqual([]);
  });

  it("routes crypto through USD (the coin's own rate is never consumed)", () => {
    const btc = account({ id: "btc", kind: "crypto", currency: "BTC" });
    expect(requiredFxCurrencies(data([btc]), "RUB")).toEqual(["USD"]);
    // USDT needs no COIN-USDT quote, but the USD→RUB leg still converts.
    const usdt = account({ id: "usdt", kind: "crypto", currency: "USDT" });
    expect(requiredFxCurrencies(data([usdt]), "RUB")).toEqual(["USD"]);
    expect(requiredFxCurrencies(data([btc]), "USD")).toEqual([]);
  });

  it("ignores accounts excluded from capital and non-leaf parents", () => {
    const d = data([
      account({ id: "excluded", currency: "USD", include_in_capital: false }),
      account({ id: "parent", currency: "EUR" }),
      account({ id: "child", currency: "USD", parent_id: "parent" }),
    ]);
    // Parent has a child → not a leaf → excluded from history; the child is
    // a leaf but RUB-only otherwise… child is USD → ["USD"].
    expect(requiredFxCurrencies(d, "RUB")).toEqual(["USD"]);
  });
});

describe("fetchCbrArchiveDate", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    runtimeProxy.value = "";
  });

  /** ASCII-only XML decodes identically under windows-1251 and UTF-8. */
  const archiveXml = (date: string, usd: string): Response => {
    const xml =
      `<ValCurs Date="${date}" name="English Rate"><Valute><ID>X</ID>` +
      `<NumeralCode>840</NumeralCode><CharCode>USD</CharCode>` +
      `<Nominal>1</Nominal><Name>US Dollar</Name><Value>${usd}</Value>` +
      `<VunitRate>${usd}</VunitRate></Valute></ValCurs>`;
    const bytes = new TextEncoder().encode(xml); // ASCII → windows-1251-safe
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer } as unknown as Response;
  };

  it("requests the proxied archive URL with DD.MM.YYYY date_req", async () => {
    runtimeProxy.value = "/quotes";
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return archiveXml("22.12.2026", "83");
    }) as typeof fetch;
    const out = await fetchCbrArchiveDate("2026-12-22");
    expect(calls[0]).toBe("/quotes/cbr/scripts/XML_daily.asp?date_req=22.12.2026");
    expect(out.error).toBeNull();
    expect(out.daily?.date).toBe("2026-12-22");
    expect(out.daily?.rates).toEqual([{ currency: "USD", rub_per_unit: "83" }]);
  });

  it("returns the fallback block date when the request falls on a holiday", async () => {
    runtimeProxy.value = "/quotes";
    globalThis.fetch = (async () => archiveXml("19.12.2026", "83")) as typeof fetch;
    const out = await fetchCbrArchiveDate("2026-12-20"); // Sun → prior Saturday
    expect(out.daily?.date).toBe("2026-12-19"); // keyed by the returned block
    expect(out.error).toBeNull();
  });

  it("never throws: HTTP errors, junk, and network failures land in error", async () => {
    runtimeProxy.value = "/quotes";
    globalThis.fetch = (async () => ({ ok: false, status: 502 }) as unknown as Response) as typeof fetch;
    expect((await fetchCbrArchiveDate("2026-12-22")).error).toBe("CBR archive: HTTP 502");

    globalThis.fetch = (async () => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode("<html>nope</html>").buffer }) as unknown as Response) as typeof fetch;
    expect((await fetchCbrArchiveDate("2026-12-22")).error).toBe("CBR archive: unrecognized feed");

    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    const out = await fetchCbrArchiveDate("2026-12-22");
    expect(out.daily).toBeNull();
    expect(out.error).toMatch(/CBR archive: offline/);
  });
});

describe("FX_ARCHIVE_CHUNK_SIZE", () => {
  it("is a small positive batch (browser per-host cap is ~6)", () => {
    expect(FX_ARCHIVE_CHUNK_SIZE).toBeGreaterThan(0);
    expect(FX_ARCHIVE_CHUNK_SIZE).toBeLessThanOrEqual(8);
  });
});