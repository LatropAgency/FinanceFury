/**
 * Portfolio tab store — replaces React portfolioSlice (server /portfolio/*).
 * Brokers are a facet, not a route: selectedBrokerId null = aggregate across
 * all leaf brokers. Per-broker read models come from @core/domain/portfolio;
 * aggregation sums decimal strings exactly (decimal.js). xirr is only defined
 * for a single broker (cash-flow replay is per-account).
 *
 * Snowball-parity analytics (shared @core/domain/analytics): value history
 * with IMOEX benchmark overlay (cached in Dexie meta), dividend forecast +
 * passive-yield stat, and transient movers from the last quote refresh.
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  buildIncome,
  buildPositions,
  buildRealized,
  buildSummary,
  operationYears,
} from "@core/domain/portfolio";
import type {
  BrokerSummaryOut,
  IncomeItemOut,
  PositionOut,
  RealizedTradeOut,
} from "@core/domain/portfolio";
import {
  buildBenchmarkOverlay,
  buildDividendForecast,
  buildDividendHistory,
  buildProfitHistory,
  buildRiskMetrics,
  buildValueHistory,
  splitMovers,
  twrIndex,
  type BenchmarkPoint,
  type DividendForecastOut,
  type DividendReliabilityOut,
  type ProfitHistoryPoint,
  type RiskMetricsOut,
  type ValueHistoryPoint,
} from "@core/domain/analytics";
import { pyAbs, pyAdd, pyCmp, pyDecimal, pyDiv, pyMul, pySub, pyStr } from "@core/domain/decimal";
import { getMeta, setMeta } from "@core/db/schema";
import { resolvePresetRange, type HistoryRangePreset } from "@core/utils/dateRange";
import { errMessage, fetchImoexHistory, type ImoexPoint } from "@/quotes/moex";
import { loadSectorCode } from "@/quotes/sectors";
import Decimal from "decimal.js";
import { shiftIsoDays, todayIso } from "@/utils/dates";
import { persistedRef } from "@/utils/prefs";
import { useDataStore } from "./data";
import { usePricesStore } from "./prices";
import { useUiStore } from "./ui";

/** Money fields of BrokerSummaryOut that sum meaningfully across brokers. */
const SUM_FIELDS = [
  "cash",
  "market_value",
  "equity",
  "deposits",
  "withdrawals",
  "dividends",
  "fees",
  "taxes",
  "realized",
  "unrealized",
  "remaining_cost",
] as const;

export interface PortfolioTotals {
  cash: string;
  market_value: string;
  equity: string;
  deposits: string;
  withdrawals: string;
  dividends: string;
  fees: string;
  taxes: string;
  realized: string;
  unrealized: string;
  remaining_cost: string;
  missing_prices: string[];
}

export const usePortfolioStore = defineStore("portfolio", () => {
  const data = useDataStore();
  const ui = useUiStore();

  const selectedBrokerId = persistedRef<string | null>("portfolio.selectedBrokerId", null);
  const showSold = persistedRef<boolean>("portfolio.showSold", false);
  const year = ref<number | null>(null);

  const brokers = computed(() => data.brokerAccounts);

  /** Effective broker scope: the selected leaf broker, or all of them. */
  const activeBrokerId = computed(() => {
    const sel = selectedBrokerId.value;
    if (sel && brokers.value.some((b) => b.id === sel)) return sel;
    return null;
  });

  const scopeBrokerIds = computed(() =>
    activeBrokerId.value ? [activeBrokerId.value] : brokers.value.map((b) => b.id),
  );

  /** Per-broker summaries for the current scope (display currency applied). */
  const perBroker = computed<BrokerSummaryOut[]>(() =>
    scopeBrokerIds.value.map((id) =>
      buildSummary(data.readData, id, ui.asOf, ui.displayCurrency),
    ),
  );

  const totals = computed<PortfolioTotals>(() => {
    const acc: Record<(typeof SUM_FIELDS)[number], string> = {
      cash: "0",
      market_value: "0",
      equity: "0",
      deposits: "0",
      withdrawals: "0",
      dividends: "0",
      fees: "0",
      taxes: "0",
      realized: "0",
      unrealized: "0",
      remaining_cost: "0",
    };
    for (const s of perBroker.value) {
      for (const f of SUM_FIELDS) {
        acc[f] = new Decimal(acc[f]).plus(s[f]).toString();
      }
    }
    return {
      ...acc,
      missing_prices: perBroker.value.flatMap((s) => s.missing_prices),
    };
  });

  /** xirr only for a single-broker scope (per-account cash-flow replay). */
  const xirr = computed<number | null>(() =>
    activeBrokerId.value ? (perBroker.value[0]?.xirr ?? null) : null,
  );

  const positions = computed<PositionOut[]>(() => {
    const list = scopeBrokerIds.value.flatMap((id) =>
      buildPositions(data.readData, id, ui.asOf, {
        currency: ui.displayCurrency,
        showSold: showSold.value,
      }),
    );
    // buildPositions scopes weight to a single broker; in the aggregated
    // "all brokers" view re-base each weight on the combined market value so
    // the column reads as a true portfolio share (single-broker view unchanged).
    let total = pyDecimal("0");
    for (const p of list) {
      if (p.market_value !== null) total = pyAdd(total, pyDecimal(p.market_value));
    }
    if (pyCmp(total, pyDecimal("0")) === 0) return list;
    return list.map((p) => ({
      ...p,
      weight: p.market_value === null ? null : pyStr(pyDiv(pyDecimal(p.market_value), total)),
    }));
  });

  /** Income items merged across brokers by group key (exact decimal sums). */
  const income = computed<IncomeItemOut[]>(() => {
    const merged = new Map<string, IncomeItemOut>();
    for (const id of scopeBrokerIds.value) {
      const items = buildIncome(data.readData, id, ui.asOf, {
        year: year.value,
        currency: ui.displayCurrency,
      });
      for (const item of items) {
        const existing = merged.get(item.key);
        if (existing) {
          existing.dividends = new Decimal(existing.dividends).plus(item.dividends).toString();
          existing.fees = new Decimal(existing.fees).plus(item.fees).toString();
          existing.realized = new Decimal(existing.realized).plus(item.realized).toString();
        } else {
          merged.set(item.key, { ...item });
        }
      }
    }
    return [...merged.values()];
  });

  const realized = computed<RealizedTradeOut[]>(() =>
    scopeBrokerIds.value
      .flatMap((id) =>
        buildRealized(data.readData, id, ui.asOf, {
          year: year.value,
          currency: ui.displayCurrency,
        }),
      )
      .sort((a, b) => (a.op_date < b.op_date ? 1 : a.op_date > b.op_date ? -1 : 0)),
  );

  /** Years with operations in scope — filter chips for income/realized. */
  const years = computed<number[]>(() => {
    const set = new Set<number>();
    for (const id of scopeBrokerIds.value) {
      for (const y of operationYears(data.readData, id, ui.asOf)) set.add(y);
    }
    return [...set].sort((a, b) => b - a);
  });

  // -------------------------------------------------------------------------
  // Snowball-parity analytics
  // -------------------------------------------------------------------------

  /** Range selector for the value chart (mirrors the capital store pattern). */
  const historyRange = persistedRef<HistoryRangePreset>("portfolio.historyRange", "1y");
  const customFrom = ref<string | null>(null);
  const customTo = ref<string | null>(null);

  const range = computed<{ from?: string; to?: string }>(() =>
    historyRange.value === "custom"
      ? { from: customFrom.value ?? undefined, to: customTo.value ?? undefined }
      : resolvePresetRange(historyRange.value, ui.asOf),
  );

  function setHistoryRange(preset: HistoryRangePreset): void {
    historyRange.value = preset;
  }

  function setCustomRange(from: string | null, to: string | null): void {
    customFrom.value = from;
    customTo.value = to;
    historyRange.value = "custom";
  }

  /** Securities-only value timeline (reporting currency), full history. */
  const valueHistory = computed<ValueHistoryPoint[]>(() =>
    buildValueHistory(data.readData, scopeBrokerIds.value, ui.displayCurrency, ui.asOf),
  );

  /** Value history filtered to the selected range. */
  const rangeHistory = computed<ValueHistoryPoint[]>(() => {
    const { from, to } = range.value;
    return valueHistory.value.filter(
      (p) => (from === undefined || p.date >= from) && (to === undefined || p.date <= to),
    );
  });

  /** Profit timeline (value incl. cash − net deposits), full history. */
  const profitHistory = computed<ProfitHistoryPoint[]>(() =>
    buildProfitHistory(data.readData, scopeBrokerIds.value, ui.displayCurrency, ui.asOf),
  );

  /** Profit history filtered to the selected range (chart). */
  const rangeProfit = computed<ProfitHistoryPoint[]>(() => {
    const { from, to } = range.value;
    return profitHistory.value.filter(
      (p) => (from === undefined || p.date >= from) && (to === undefined || p.date <= to),
    );
  });

  /**
   * Chart series: time-weighted index-100 (null when unusable). Buys/sells are
   * netted out per day, so the line reflects market performance, not the size
   * of the securities book — see twrIndex.
   */
  const portfolioIndexed = computed<string[] | null>(() => twrIndex(rangeHistory.value));

  /** IMOEX closes from the last fetch (cached in Dexie meta, same-day TTL). */
  const imoexCloses = ref<Array<{ date: string; close: string }>>([]);
  const benchmarkStatus = ref<"idle" | "loading" | "error">("idle");
  const benchmarkError = ref<string | null>(null);

  /** Benchmark overlay aligned to the range's portfolio dates (null = none). */
  const benchmarkSeries = computed<BenchmarkPoint[] | null>(() =>
    buildBenchmarkOverlay(
      rangeHistory.value.map((p) => p.date),
      imoexCloses.value,
    ),
  );

  /**
   * Load IMOEX history from 14 days before the range's first portfolio date
   * (fallback: range start) so a trading-day close ≤ the anchor always exists.
   * Same-day results are cached per fetch date in Dexie meta; refetches only
   * when the anchor date changes or the cache is stale. Never throws.
   */
  // Anchor of the in-flight fetch: a range change during loading must not be
  // dropped — it re-triggers ensureBenchmark after the current load settles.
  let benchmarkFetchAnchor: string | null = null;
  let benchmarkDirty = false;

  async function ensureBenchmark(): Promise<void> {
    const from = rangeHistory.value[0]?.date ?? range.value.from;
    if (from === undefined) return; // nothing to anchor the overlay to
    if (benchmarkStatus.value === "loading") {
      if (benchmarkFetchAnchor !== from) benchmarkDirty = true;
      return;
    }
    const today = todayIso();
    // Fetch 14 days before the anchor: the anchor may be a weekend/holiday
    // with no IMOEX close ≤ it, which would leave the overlay without a base.
    // The cache key tracks the actual fetch date so stale-anchor entries miss.
    const fetchFrom = shiftIsoDays(from, -14);
    const key = `imoex.${fetchFrom}`;
    benchmarkFetchAnchor = from;
    benchmarkStatus.value = "loading";
    benchmarkError.value = null;
    try {
      let points: ImoexPoint[] | null = null;
      const cached = await getMeta(key);
      if (cached !== undefined) {
        const parsed = JSON.parse(cached) as { fetchedAt?: string; points?: ImoexPoint[] };
        if (parsed.fetchedAt === today && Array.isArray(parsed.points) && parsed.points.length > 0) {
          points = parsed.points;
        }
      }
      if (points === null) {
        const res = await fetchImoexHistory(fetchFrom);
        points = res.points;
        // Cache only fully successful non-empty results; a failed/partial fetch
        // must stay retryable (same-day TTL would otherwise poison the cache).
        if (res.error === null && points.length > 0) {
          await setMeta(key, JSON.stringify({ fetchedAt: today, points }));
        }
        if (res.error !== null) {
          benchmarkError.value = res.error;
          benchmarkStatus.value = "error";
          return;
        }
      }
      imoexCloses.value = points;
      benchmarkStatus.value = "idle";
    } catch (err) {
      benchmarkError.value = errMessage(err);
      benchmarkStatus.value = "error";
    } finally {
      benchmarkFetchAnchor = null;
      if (benchmarkDirty) {
        benchmarkDirty = false;
        await ensureBenchmark();
      }
    }
  }

  // --- sector enrichment (ISS indices → sector code, Dexie-cached) -----------
  /** Ticker (uppercase) → sector index code; a null value means MOEX reports
   *  no sector index for it. Missing entry = not yet resolved. */
  const sectorByTicker = ref<Map<string, string | null>>(new Map());
  const sectorError = ref<string | null>(null);
  let sectorsRunning: Promise<void> | null = null;

  async function runSectorEnrichment(tickers: readonly string[]): Promise<void> {
    const targets: string[] = [];
    const seen = new Set<string>();
    for (const raw of tickers) {
      const t = raw.toUpperCase();
      if (seen.has(t) || sectorByTicker.value.has(t)) continue;
      seen.add(t);
      const pos = positions.value.find((p) => p.ticker.toUpperCase() === t);
      // Record-provided sector wins — no ISS call needed for it.
      if (pos !== undefined && pos.sector !== null && pos.sector !== "") continue;
      targets.push(t);
    }
    if (targets.length === 0) return;
    sectorError.value = null;
    const results = await Promise.all(targets.map((t) => loadSectorCode(t)));
    const next = new Map(sectorByTicker.value);
    let error: string | null = null;
    for (let i = 0; i < targets.length; i++) {
      const res = results[i]!;
      if (res.error !== null) error = res.error;
      else next.set(targets[i]!, res.code); // code, or null = no sector index
    }
    sectorByTicker.value = next;
    sectorError.value = error;
  }

  /**
   * Resolve sectors for the given tickers (default: current positions).
   * Dedupes concurrent runs — tickers requested while a run is in flight are
   * queued and drained by it. Never throws; failures land in `sectorError`
   * and stay uncached (retryable).
   */
  let sectorsQueued: string[] = [];

  function ensureSectors(tickers?: readonly string[]): Promise<void> {
    const list = [...(tickers ?? positions.value.map((p) => p.ticker))];
    if (sectorsRunning !== null) {
      sectorsQueued.push(...list);
      return sectorsRunning;
    }
    sectorsRunning = (async () => {
      let batch = list;
      for (;;) {
        if (batch.length > 0) await runSectorEnrichment(batch);
        if (sectorsQueued.length === 0) return;
        batch = sectorsQueued.splice(0);
      }
    })().finally(() => {
      sectorsRunning = null;
    });
    return sectorsRunning;
  }

  /** Risk/return metrics vs IMOEX for the selected range (index-100 basis). */
  const riskMetrics = computed<RiskMetricsOut>(() =>
    buildRiskMetrics(
      portfolioIndexed.value,
      benchmarkSeries.value === null ? null : benchmarkSeries.value.map((p) => p.value),
    ),
  );

  /**
   * Range-relative gap vs the benchmark in percentage points (TWR basis):
   * |portfolio TWR − benchmark TWR| = |alpha|; `ahead` picks the wording. null
   * when either series is unusable. The old money amount is dropped — under TWR
   * a RUB difference is meaningless (the rate is capital-size independent).
   */
  const benchmarkGap = computed<{ pct: string; ahead: boolean } | null>(() => {
    const alpha = riskMetrics.value.alphaPct;
    if (alpha === null) return null;
    const a = pyDecimal(alpha);
    return { pct: pyStr(pyAbs(a)), ahead: pyCmp(a, pyDecimal("0")) > 0 };
  });

  /** Dividend forecast in the reporting currency (items + total). */
  const forecast = computed<DividendForecastOut>(() =>
    buildDividendForecast(data.readData, scopeBrokerIds.value, ui.displayCurrency, ui.asOf),
  );

  /** Received dividends grouped by year + simplified reliability rating. */
  const dividendHistory = computed<DividendReliabilityOut>(() =>
    buildDividendHistory(data.readData, scopeBrokerIds.value, ui.displayCurrency, ui.asOf),
  );

  /** Profit = equity − net deposits (deposits − withdrawals). */
  const profit = computed<string>(() =>
    pyStr(
      pySub(
        pyDecimal(totals.value.equity),
        pySub(pyDecimal(totals.value.deposits), pyDecimal(totals.value.withdrawals)),
      ),
    ),
  );

  /** Passive income % = forecast total ÷ market value × 100 (null: no value). */
  const passiveYieldPct = computed<string | null>(() => {
    const mv = pyDecimal(totals.value.market_value);
    if (pyCmp(mv, pyDecimal("0")) <= 0) return null;
    return pyStr(pyDiv(pyMul(pyDecimal(forecast.value.total), pyDecimal("100")), mv));
  });

  const prices = usePricesStore();

  /**
   * Top gainers/losers among in-scope positions with a transient %-change from
   * the last MOEX refresh (max 10 each side; positions without change excluded).
   */
  const movers = computed(() => {
    // Dedupe by uppercase ticker: a ticker held in two accounts must not
    // occupy two slots (same change % on both rows).
    const byTicker = new Map<string, { ticker: string; name: string; price: string; change: number }>();
    for (const pos of positions.value) {
      if (pos.price === null) continue;
      const t = pos.ticker.toUpperCase();
      if (byTicker.has(t)) continue;
      const change = prices.quotesByTicker.get(t)?.change;
      if (change === undefined) continue;
      byTicker.set(t, {
        ticker: pos.ticker,
        name: pos.short_name ?? pos.name ?? pos.ticker,
        price: pos.price,
        change,
      });
    }
    const { gainers, losers } = splitMovers([...byTicker.values()]);
    return { gainers: gainers.slice(0, 10), losers: losers.slice(0, 10) };
  });

  function setBroker(brokerId: string | null): void {
    selectedBrokerId.value = brokerId;
  }

  function setYear(value: number | null): void {
    year.value = value;
  }

  return {
    selectedBrokerId,
    showSold,
    activeBrokerId,
    scopeBrokerIds,
    brokers,
    year,
    years,
    perBroker,
    totals,
    xirr,
    positions,
    income,
    realized,
    historyRange,
    customFrom,
    customTo,
    range,
    valueHistory,
    rangeHistory,
    profitHistory,
    rangeProfit,
    portfolioIndexed,
    imoexCloses,
    benchmarkSeries,
    benchmarkStatus,
    benchmarkError,
    ensureBenchmark,
    sectorByTicker,
    sectorError,
    ensureSectors,
    riskMetrics,
    benchmarkGap,
    forecast,
    dividendHistory,
    profit,
    passiveYieldPct,
    movers,
    setBroker,
    setYear,
    setHistoryRange,
    setCustomRange,
  };
});