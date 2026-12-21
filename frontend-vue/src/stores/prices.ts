/**
 * Prices & FX store — replaces React pricesSlice (server /prices thunks).
 * Client-side resolution over local records via the pure @core/domain/fx and
 * @core/domain/readData lookups. Manual overrides (price + FX) are actions
 * that write `source: "manual"` rows; the P5 quote engine (quotes/) writes
 * `source: "moex"|"okx"` rows through the same upserts; the CBR daily sync
 * writes `source: "cbr"` FX rows (proxy-gated — CBR sends no CORS headers).
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { getRate, getLatestRate } from "@core/domain/fx";
import { pyStr, type PyDecimal } from "@core/domain/decimal";
import { priceAsOf } from "@core/domain/readData";
import { getMeta, setMeta } from "@core/db/schema";
import type { FxRateRecord, PriceRecord } from "@core/db/records";
import { newId, nowIso } from "@/utils/time";
import { todayIso } from "@/utils/dates";
import { runQuoteRefresh, type QuoteTarget } from "@/quotes/engine";
import { planBackfill, buildBackfillRecords, fetchTargetHistory } from "@/quotes/backfill";
import { collectCapitalEventDates } from "@core/domain/capital";
import { fetchCbrDaily } from "@/quotes/cbr";
import {
  FX_ARCHIVE_CHUNK_SIZE,
  fetchCbrArchiveDate,
  planFxHistory,
  requiredFxCurrencies,
} from "@/quotes/fxArchive";
import { hasQuoteProxy } from "@/quotes/proxy";
import { errMessage } from "@/quotes/moex";
import { useDataStore } from "./data";
import { useUiStore } from "./ui";

export interface LatestQuote {
  ticker: string;
  price: string;
  date: string;
  source: PriceRecord["source"];
  /**
   * Transient %-change from the latest quote refresh (MOEX LASTCHANGEPRCNT) —
   * never persisted. Absent when the last refresh carried no change for the
   * ticker (or no refresh ran yet).
   */
  change?: number;
}

export const usePricesStore = defineStore("prices", () => {
  const data = useDataStore();
  const ui = useUiStore();

  /**
   * Transient %-change per uppercase ticker from the last quote refresh —
   * reactive side-channel merged into quotesByTicker (never persisted).
   */
  const quoteChanges = ref<Record<string, number>>({});

  /** Ticker → newest quote on-or-before as_of (position pages mark missing). */
  const quotesByTicker = computed<Map<string, LatestQuote>>(() => {
    const map = new Map<string, LatestQuote>();
    for (const inst of data.instruments) {
      const rec = priceAsOf(data.readData, inst.id, ui.asOf);
      if (rec === null) continue;
      const ticker = inst.ticker.toUpperCase();
      const change = quoteChanges.value[ticker];
      map.set(ticker, {
        ticker: inst.ticker,
        price: rec.price,
        date: rec.date,
        source: rec.source,
        ...(change !== undefined ? { change } : {}),
      });
    }
    return map;
  });

  function latestQuote(ticker: string): LatestQuote | undefined {
    return quotesByTicker.value.get(ticker.toUpperCase());
  }

  /**
   * Newest price-row date (YYYY-MM-DD) across all instruments; "" when none.
   * The freshness signal for the stale-quotes banner: when it is older than
   * today, no refresh has written a usable quote lately.
   */
  const latestQuoteDate = computed<string>(() => {
    let latest = "";
    for (const p of data.prices) if (p.date > latest) latest = p.date;
    return latest;
  });

  /** FX: RUB → 1; else newer of latest manual vs cbr rate (domain semantics). */
  function rateFor(currency: string): PyDecimal | null {
    return getRate(data.fxRates, currency, ui.asOf);
  }

  /** Display string for a rate (null when no rate exists → UI shows em-dash). */
  function rateText(currency: string): string | null {
    const rate = rateFor(currency);
    return rate === null ? null : pyStr(rate);
  }

  /**
   * Currencies held by accounts (non-RUB) lacking any rate ≤ as_of — drives
   * the Settings › FX card "needs a rate" list.
   */
  const currenciesNeedingRate = computed<string[]>(() => {
    const set = new Set<string>();
    for (const acc of data.accounts) {
      const code = acc.currency.toUpperCase();
      if (code === "RUB") continue;
      if (getRate(data.fxRates, code, ui.asOf) === null) set.add(code);
    }
    return [...set].sort();
  });

  // --- manual overrides ------------------------------------------------------
  /** Manual price override for one instrument on a date (source: manual). */
  async function setManualPrice(
    instrumentId: string,
    date: string,
    price: string,
  ): Promise<void> {
    const rec: PriceRecord = {
      id: newId(),
      instrument_id: instrumentId,
      date,
      price,
      source: "manual",
      local_updated_at: nowIso(),
    };
    await data.upsertPrices([rec]);
  }

  /** Manual FX override (source: manual) — wins per getRate date precedence. */
  async function setManualFxRate(currency: string, date: string, rubPerUnit: string): Promise<void> {
    const rec: FxRateRecord = {
      id: newId(),
      currency: currency.trim().toUpperCase(),
      date,
      rub_per_unit: rubPerUnit,
      source: "manual",
      local_updated_at: nowIso(),
    };
    await data.upsertFxRates([rec]);
  }

  async function deleteFxRate(id: string): Promise<void> {
    await data.deleteFxRate(id);
  }

  /** All manual FX rows for a currency, newest first (override management). */
  const manualFxRates = computed<FxRateRecord[]>(() =>
    data.fxRates
      .filter((r) => r.source === "manual")
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
  );

  /** Newest manual rate row for a currency, for prefilling the override form. */
  function latestManualRate(currency: string): FxRateRecord | null {
    return getLatestRate(data.fxRates, currency, "9999-12-31", "manual");
  }

  // --- quote refresh (P5 engine) ------------------------------------------------
  const quoteStatus = ref<"idle" | "running" | "done">("idle");
  /** {done, total} progress units while running; null otherwise. */
  const quoteProgress = ref<{ done: number; total: number } | null>(null);
  /** Last refresh outcome: rows written + per-chunk/ticker errors. */
  const quoteResult = ref<{ fetched: number; errors: string[] } | null>(null);

  /**
   * The valued set a refresh targets: instruments referenced by any operation,
   * plus the `${COIN}-USDT` instruments backing crypto accounts — those are
   * valued from their balance alone (capital.ts `cryptoToUsdt`), so they must
   * be priced even when no operation references them yet.
   */
  const quoteTargets = computed<QuoteTarget[]>(() => {
    const ids = new Set<string>();
    for (const op of data.operations) {
      if (op.instrument_id) ids.add(op.instrument_id);
    }
    for (const acc of data.accounts) {
      if (acc.kind !== "crypto") continue;
      const coin = acc.currency.toUpperCase();
      if (coin === "USDT") continue; // stablecoin needs no quote
      const pair = `${coin}-USDT`;
      const inst = data.instruments.find((i) => i.ticker.toUpperCase() === pair);
      if (inst) ids.add(inst.id);
    }
    const out: QuoteTarget[] = [];
    for (const inst of data.instruments) {
      if (ids.has(inst.id)) out.push({ ticker: inst.ticker, instrumentId: inst.id });
    }
    return out;
  });

  /**
   * Fetch current MOEX/OKX quotes for every valued instrument and persist
   * source-tagged rows (MOEX rows carry their session date). Manual overrides
   * are never touched — and an instrument with a manual price dated `today`
   * is skipped, so a refresh can never leave two rows for one (instrument,
   * date) whose winner depends on row iteration order in `priceAsOf`.
   */
  async function refreshQuotes(): Promise<void> {
    if (quoteStatus.value === "running") return;
    quoteStatus.value = "running";
    quoteResult.value = null;
    quoteChanges.value = {}; // transient: stale changes must not survive a failed refresh
    try {
      const today = todayIso();
      const manualToday = new Set(
        data.prices
          .filter((p) => p.source === "manual" && p.date === today)
          .map((p) => p.instrument_id),
      );
      const targets = quoteTargets.value.filter((tg) => !manualToday.has(tg.instrumentId));
      const outcome = await runQuoteRefresh(targets, today, (done, total) => {
        quoteProgress.value = { done, total };
      });
      await data.upsertPrices(outcome.records);
      quoteChanges.value = outcome.changes;
      quoteResult.value = { fetched: outcome.fetched, errors: outcome.errors };
    } catch (err) {
      quoteResult.value = {
        fetched: 0,
        errors: [err instanceof Error ? err.message : String(err)],
      };
    } finally {
      quoteProgress.value = null;
      quoteStatus.value = "done";
    }
  }

  // --- boot auto-refresh -------------------------------------------------------
  /** Meta key: ISO timestamp of the last *successful* boot auto-refresh. */
  const AUTO_REFRESH_META_KEY = "lastQuoteAutoRefreshAt";
  /** Meta key: ISO timestamp of the last *successful* boot CBR sync. */
  const CBR_AUTO_SYNC_META_KEY = "lastCbrAutoSyncAt";
  /**
   * Skip a boot refresh when a successful one landed within this window —
   * rapid reloads must not hammer the quote endpoints, but a stale-price
   * session older than the window always re-fetches.
   */
  const AUTO_REFRESH_MIN_INTERVAL_MS = 15 * 60_000;

  /** True when a successful run of `key` landed inside the throttle window. */
  async function syncedWithinWindow(key: string): Promise<boolean> {
    try {
      const last = await getMeta(key);
      if (last === undefined) return false;
      // Only skip on a plausible non-negative age inside the window: a
      // clock-skewed future timestamp (or an unparseable value — NaN age)
      // must not suppress the refresh forever.
      const age = Date.now() - Date.parse(last);
      return Number.isFinite(age) && age >= 0 && age < AUTO_REFRESH_MIN_INTERVAL_MS;
    } catch {
      // Throttle unreadable — refresh anyway; a duplicate fetch is idempotent
      // (deterministic row ids, same-day overwrite).
      return false;
    }
  }

  /**
   * Boot-time quote + CBR refresh. The app must never depend on the user
   * pressing «Обновить цены» or «Курсы ЦБ»: both refresh silently once the
   * store is loaded. Never throws — failures land in quoteResult/cbrResult
   * errors and cached rows stay untouched, so pages keep showing the last
   * known values.
   */
  async function autoRefreshOnBoot(): Promise<void> {
    // refreshQuotes() guards its own in-flight state; CBR must still run when
    // a quote refresh is already underway (independent phases).
    if (!(await syncedWithinWindow(AUTO_REFRESH_META_KEY))) {
      await refreshQuotes();
      // Stamp only on a refresh that actually wrote quotes: an offline/stalled
      // boot must not burn the window — the next launch retries for free. With
      // an empty target set there is nothing to fetch, and refreshQuotes([]) is
      // a network no-op on every boot.
      if ((quoteResult.value?.fetched ?? 0) > 0) {
        try {
          await setMeta(AUTO_REFRESH_META_KEY, nowIso());
        } catch {
          // Bookkeeping failed → next boot re-fetches. Harmless.
        }
      }
    }
    // Separate key: a CBR success must not suppress a retry of failed quotes
    // (and vice versa) — without a proxy MOEX errors while CBR still works.
    if (!(await syncedWithinWindow(CBR_AUTO_SYNC_META_KEY))) {
      await syncCbrRates();
      if ((cbrResult.value?.synced ?? 0) > 0) {
        try {
          await setMeta(CBR_AUTO_SYNC_META_KEY, nowIso());
        } catch {
          // Bookkeeping failed → next boot re-fetches. Harmless.
        }
      }
    }
    // History backfill is idempotent via the row-coverage gate (no meta
    // throttle): a covered DB plans to nothing, an uncovered one fills. Runs
    // before the FX archive so price movement (the hero delta) lands first.
    // Guards its own in-flight state; never throws.
    await backfillPriceHistory();
    // FX history archive runs last — same row-based gate (covered dates plan
    // to nothing), proxy-gated, no-op for RUB-only data. Never throws.
    await syncFxHistory();
  }

  // --- CBR daily FX sync -------------------------------------------------------
  const cbrStatus = ref<"idle" | "running" | "done">("idle");
  /** Last sync outcome: rows written, feed date, and errors. */
  const cbrResult = ref<{ synced: number; date: string; errors: string[] } | null>(null);

  /**
   * Fetch today's CBR daily rates and persist `source: "cbr"` rows with
   * deterministic ids (`cbr-<currency>-<date>`) — re-syncs are idempotent and
   * never collide with manual rows (newId). getRate precedence (newer of
   * latest-manual vs latest-cbr) means manual overrides still win.
   */
  async function syncCbrRates(): Promise<void> {
    if (cbrStatus.value === "running") return;
    cbrStatus.value = "running";
    cbrResult.value = null;
    try {
      const { daily, error } = await fetchCbrDaily();
      if (error || daily === null) {
        cbrResult.value = { synced: 0, date: "", errors: [error ?? "CBR: empty response"] };
        return;
      }
      const ts = nowIso();
      const recs: FxRateRecord[] = daily.rates.map((r) => ({
        id: `cbr-${r.currency}-${daily.date}`,
        currency: r.currency,
        date: daily.date,
        rub_per_unit: r.rub_per_unit,
        source: "cbr",
        local_updated_at: ts,
      }));
      await data.upsertFxRates(recs);
      cbrResult.value = { synced: recs.length, date: daily.date, errors: [] };
    } catch (err) {
      cbrResult.value = { synced: 0, date: "", errors: [errMessage(err)] };
    } finally {
      cbrStatus.value = "done";
    }
  }

  // --- historical price backfill ------------------------------------------------
  const backfillStatus = ref<"idle" | "running" | "done">("idle");
  /** Last backfill outcome: rows written + per-instrument fetch errors. */
  const backfillResult = ref<{ backfilled: number; errors: string[] } | null>(null);

  /**
   * Fill the capital-history window with dated price rows for every valued
   * instrument whose history does not yet reach the window start
   * (planBackfill). Runs after the boot quote refresh; the row-based coverage
   * gate makes it idempotent — a completed backfill plans to nothing on the
   * next boot, while a failed instrument stays uncovered and retries. Partial
   * fetches are never persisted (a half-filled window would read as covered
   * and strand the gap), so errors surface and the whole instrument retries.
   * An instrument with no history at all (delisted, or a typo'd ticker) stays
   * uncovered and silently retries each boot — one small request, the same
   * silent semantics as the engine's missing quote. Never throws.
   */
  async function backfillPriceHistory(): Promise<void> {
    if (backfillStatus.value === "running") return;
    const targets = quoteTargets.value;
    if (targets.length === 0) return;
    const eventDates = collectCapitalEventDates(data.readData);
    if (eventDates.length === 0) return; // no capital window to fill
    const today = todayIso();
    const items = planBackfill(targets, data.prices, eventDates[0], today);
    if (items.length === 0) return; // every instrument already covered
    backfillStatus.value = "running";
    backfillResult.value = null;
    const errors: string[] = [];
    const records: PriceRecord[] = [];
    const manualDates = new Set(
      data.prices
        .filter((p) => p.source === "manual")
        .map((p) => `${p.instrument_id}:${p.date}`),
    );
    for (const item of items) {
      const { points, source, error } = await fetchTargetHistory(item.target, item.from, item.to);
      if (error) {
        errors.push(error); // skip partial rows — retry the whole instrument later
        continue;
      }
      records.push(...buildBackfillRecords(item.target, points, source, today, manualDates, nowIso()));
    }
    let persisted = 0;
    try {
      await data.upsertPrices(records);
      persisted = records.length;
    } catch (err) {
      // IndexedDB write failed — nothing landed, so the coverage gate stays
      // open and the next boot retries the whole set.
      errors.push(errMessage(err));
    }
    backfillResult.value = { backfilled: persisted, errors };
    backfillStatus.value = "done";
  }

  // --- FX history archive ------------------------------------------------------
  const fxHistoryStatus = ref<"idle" | "running" | "done">("idle");
  /** Last archive run outcome: rows written + deduped fetch errors. */
  const fxHistoryResult = ref<{ fetched: number; errors: string[] } | null>(null);

  /**
   * Fill missing past CBR rate dates over the capital window so the chart
   * converts non-RUB holdings on every day (convertAmount backfills to the
   * latest rate on-or-before each day). Proxy-only — the archive sends no CORS
   * headers — and a no-op when no capital history consumes FX (RUB-only data).
   * Row-based gate, no meta throttle: covered dates plan to nothing, holiday
   * fallbacks are idempotent overwrites, and a failed/partial run leaves the
   * missing dates open for the next boot. A fully-failed chunk aborts the run
   * early instead of burning timeouts on every chunk — and the plan runs
   * newest-first, so that abort only fires when even the newest dates fail
   * (network/proxy down); a rejection at the old end (window older than the
   * archive's coverage) just cuts the old tail, which the row-gate re-requests.
   * Never throws.
   */
  async function syncFxHistory(): Promise<void> {
    if (fxHistoryStatus.value === "running") return;
    if (!hasQuoteProxy()) return; // archive is proxy-only
    if (requiredFxCurrencies(data.readData, ui.displayCurrency).length === 0) return;
    const eventDates = collectCapitalEventDates(data.readData);
    if (eventDates.length === 0) return; // no capital window to fill
    const today = todayIso();
    const covered = new Set(
      data.fxRates.filter((r) => r.source === "cbr").map((r) => r.date),
    );
    const missing = planFxHistory(covered, eventDates[0], today);
    if (missing.length === 0) return; // history fully cached
    fxHistoryStatus.value = "running";
    fxHistoryResult.value = null;
    const errors: string[] = [];
    const records: FxRateRecord[] = [];
    const ts = nowIso();
    let down = false;
    // Newest-first: the abort below then fires only when even the newest
    // dates fail (network/proxy down). A rejection at the old end (window
    // older than the archive's coverage) can't strand the recent dates —
    // it just cuts the old tail, which the row-gate re-requests next boot.
    missing.reverse();
    for (let i = 0; i < missing.length && !down; i += FX_ARCHIVE_CHUNK_SIZE) {
      const chunk = missing.slice(i, i + FX_ARCHIVE_CHUNK_SIZE);
      const results = await Promise.all(chunk.map((d) => fetchCbrArchiveDate(d)));
      // Whole chunk failed → network/proxy down; stop and retry on next boot.
      if (results.every((r) => r.daily === null)) down = true;
      for (const r of results) {
        if (r.error !== null) errors.push(r.error);
        const daily = r.daily;
        if (daily === null) continue;
        // Key by the returned block date — holiday requests fall back to the
        // prior block, and re-writing that row is an idempotent overwrite.
        for (const rate of daily.rates) {
          records.push({
            id: `cbr-${rate.currency}-${daily.date}`,
            currency: rate.currency,
            date: daily.date,
            rub_per_unit: rate.rub_per_unit,
            source: "cbr",
            local_updated_at: ts,
          });
        }
      }
    }
    let persisted = 0;
    if (records.length > 0) {
      try {
        await data.upsertFxRates(records);
        persisted = records.length;
      } catch (err) {
        // IndexedDB write failed — nothing landed, so the gate stays open.
        errors.push(errMessage(err));
      }
    }
    fxHistoryResult.value = { fetched: persisted, errors: [...new Set(errors)] };
    fxHistoryStatus.value = "done";
  }

  /**
   * Re-run whichever refresh last errored (quotes / CBR / backfill / FX
   * archive) — wired to the `window` "online" event so a boot while offline
   * self-heals on reconnect. Each function guards its own in-flight state;
   * never throws.
   */
  function retryFailedSync(): void {
    if ((quoteResult.value?.errors.length ?? 0) > 0) void refreshQuotes();
    if ((cbrResult.value?.errors.length ?? 0) > 0) void syncCbrRates();
    if ((backfillResult.value?.errors.length ?? 0) > 0) void backfillPriceHistory();
    if ((fxHistoryResult.value?.errors.length ?? 0) > 0) void syncFxHistory();
  }

  return {
    quotesByTicker,
    latestQuote,
    latestQuoteDate,
    quoteChanges,
    rateFor,
    rateText,
    currenciesNeedingRate,
    manualFxRates,
    setManualPrice,
    setManualFxRate,
    deleteFxRate,
    latestManualRate,
    quoteStatus,
    quoteProgress,
    quoteResult,
    quoteTargets,
    refreshQuotes,
    autoRefreshOnBoot,
    cbrStatus,
    cbrResult,
    syncCbrRates,
    backfillStatus,
    backfillResult,
    backfillPriceHistory,
    fxHistoryStatus,
    fxHistoryResult,
    syncFxHistory,
    retryFailedSync,
  };
});