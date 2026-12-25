<script setup lang="ts">
/** Tab 2 — Portfolio (Snowball-style home): stat cards, value chart with IMOEX
    overlay, gainers/losers, allocation pie, positions with detail sheet. */
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter, useRoute } from "vue-router";
import { Button, Navbar, Searchbar } from "konsta/vue";
import DatePicker from "@/components/DatePicker.vue";
import FilterChip from "@/components/FilterChip.vue";
import OperationSheet from "@/components/OperationSheet.vue";
import ReportTable from "@/components/ReportTable.vue";
import BottomSheet from "@/components/BottomSheet.vue";
import ActiveFilterChip from "@/components/ActiveFilterChip.vue";
import VChart from "vue-echarts";
import "@/charts/echarts";
import type { PositionOut } from "@core/domain/portfolio";
import type { OperationType } from "@core/db/records";
import {
  parseDec,
  pyAdd,
  pyCmp,
  pyDiv,
  pyMul,
  pyDecimal,
  pyStr,
  type PyDecimal,
} from "@core/domain/decimal";
import { HISTORY_RANGE_OPTIONS, type HistoryRangePreset } from "@core/utils/dateRange";
import {
  buildMonthlyReportRows,
  filterReportRows,
  groupReportRows,
  reportFilename,
  reportRowsToCsv,
  type ReportGroup,
  type ReportPeriod,
  type ReportRow,
} from "@core/domain/reportCsv";
import { downloadFile } from "@/utils/download";
import { useCalendarStore } from "@/stores/calendar";
import { usePortfolioStore } from "@/stores/portfolio";
import { useDataStore } from "@/stores/data";
import { usePricesStore } from "@/stores/prices";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatCompactNumber, formatMoney, moneyDecimal } from "@/format/money";
import { isoToDate as toLocalDate } from "@/utils/dates";
import { selectClass } from "@/utils/inputStyles";
import { mergeQuery, qStr } from "@/utils/view-query";
import AsOfBar from "@/components/AsOfBar.vue";
import EmptyState from "@/components/EmptyState.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";
import TickerAvatar from "@/components/TickerAvatar.vue";

const { t } = useI18n();
const router = useRouter();
const portfolio = usePortfolioStore();
const data = useDataStore();
const prices = usePricesStore();
const ui = useUiStore();

const search = ref("");
const opSheetOpen = ref(false);
const opInitialType = ref<OperationType>("buy");

// --- broker chips -------------------------------------------------------------
const brokerChips = computed(() =>
  portfolio.brokers.map((b) => ({ id: b.id, name: b.name })),
);

// --- shared chart theme -------------------------------------------------------
const axisColor = computed(() => (ui.dark ? "#8b95a5" : "#6b7280"));
const gridColor = computed(() => (ui.dark ? "#232c3a" : "#e5e7eb"));
// iOS system palette for allocation slices (same as Capital page).
const PIE_COLORS = ["#0a84ff", "#30d158", "#bf5af2", "#ff9f0a", "#ff375f", "#5e5ce6", "#64d2ff"];

// --- Snowball parity: range selector + value chart with IMOEX overlay ---------
const rangeOptions = computed<Array<{ value: HistoryRangePreset; label: string }>>(() =>
  HISTORY_RANGE_OPTIONS.map((opt) => ({ value: opt.value, label: t(`capital.range.${opt.value}`) })),
);

function onCustomFrom(value: string | null): void {
  portfolio.setCustomRange(value, portfolio.customTo);
}
function onCustomTo(value: string | null): void {
  portfolio.setCustomRange(portfolio.customFrom, value);
}

// --- tabs: overview / dividends / report ----------------------------------------
type PortfolioTab = "overview" | "dividends" | "report";
const activeTab = ref<PortfolioTab>("overview");
const tabOptions = computed<Array<{ value: PortfolioTab; label: string }>>(() => [
  { value: "overview", label: t("portfolio.tabOverview") },
  { value: "dividends", label: t("portfolio.tabDividends") },
  { value: "report", label: t("portfolio.tabReport") },
]);

// --- monthly report table (Snowball "Отчет" parity) ------------------------------
const reportGroup = ref<ReportGroup>("month");
const reportPeriod = ref<ReportPeriod>("all");
const reportGroupOptions = computed<Array<{ value: ReportGroup; label: string }>>(() => [
  { value: "month", label: t("portfolio.groupMonth") },
  { value: "quarter", label: t("portfolio.groupQuarter") },
  { value: "year", label: t("portfolio.groupYear") },
]);
const reportPeriodOptions = computed<Array<{ value: ReportPeriod; label: string }>>(() => [
  { value: "all", label: t("portfolio.periodAll") },
  { value: "1y", label: t("portfolio.period1y") },
  { value: "3y", label: t("portfolio.period3y") },
  { value: "ytd", label: t("portfolio.periodYtd") },
]);

/** Base month rows — independent of the grouping/period controls. */
const reportBaseRows = computed<ReportRow[]>(() =>
  buildMonthlyReportRows(data.readData, portfolio.scopeBrokerIds, ui.displayCurrency, ui.asOf),
);
/** Filtered + grouped rows — exactly what the table and the CSV export show. */
const reportRows = computed<ReportRow[]>(() =>
  groupReportRows(filterReportRows(reportBaseRows.value, reportPeriod.value, ui.asOf), reportGroup.value),
);

/** CSV export mirrors the on-screen table (grouping + period applied). */
const exportError = ref<string | null>(null);
function exportReport(): void {
  exportError.value = null;
  try {
    downloadFile(reportFilename(reportGroup.value), reportRowsToCsv(reportRows.value), "text/csv");
  } catch (e) {
    exportError.value = e instanceof Error ? e.message : String(e);
  }
}

/** Portfolio TWR vs IMOEX, both indexed to 100 at the range start. */
const valueChartOption = computed(() => {
  const dates = portfolio.rangeHistory.map((p) => p.date);
  const indexed = portfolio.portfolioIndexed;
  const benchmark = portfolio.benchmarkSeries;
  return {
    grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      valueFormatter: (v: number) => formatCompactNumber(v, ui.localeTag),
    },
    xAxis: {
      type: "category",
      data: dates,
      boundaryGap: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        fontSize: 10,
        color: axisColor.value,
        hideOverlap: true,
        showMinLabel: true,
        showMaxLabel: true,
        // Shorten ISO to dd.MM (mirrors the Capital chart).
        formatter: (v: string) => (v.length === 10 ? `${v.slice(8, 10)}.${v.slice(5, 7)}` : v),
      },
    },
    yAxis: {
      type: "value",
      axisLabel: {
        fontSize: 10,
        color: axisColor.value,
        formatter: (v: number) =>
          formatCompactNumber(v, ui.localeTag),
      },
      splitLine: { lineStyle: { color: gridColor.value } },
    },
    series: [
      ...(indexed !== null
        ? [
            {
              type: "line",
              showSymbol: false,
              data: indexed.map(Number),
              lineStyle: { width: 2.5, color: "#0a84ff" },
              areaStyle: {
                type: "linear",
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: "rgba(10,132,255,0.25)" },
                  { offset: 1, color: "rgba(10,132,255,0)" },
                ],
              },
            },
          ]
        : []),
      ...(benchmark !== null
        ? [
            {
              type: "line",
              showSymbol: false,
              data: benchmark.map((p) => Number(p.value)),
              lineStyle: { width: 1.5, color: axisColor.value, type: "dashed" },
            },
          ]
        : []),
    ],
  };
});

const hasValueChart = computed(
  () => portfolio.portfolioIndexed !== null && portfolio.rangeHistory.length > 1,
);

// --- profit-over-time chart (₽ / % of net deposits toggle) -----------------------
const profitMode = ref<"sum" | "pct">("sum");
const profitModeOptions = computed<
  ReadonlyArray<{ value: "sum" | "pct"; label: string; ariaLabel?: string }>
>(() => [
  // Σ is language-neutral like the % sibling; the word stays the a11y name.
  { value: "sum", label: t("portfolio.profitModeSum"), ariaLabel: t("portfolio.profitModeSumAria") },
  { value: "pct", label: t("portfolio.profitModePct") },
]);

const hasProfitChart = computed(() => portfolio.rangeProfit.length > 1);

/** Percent mode needs a positive net-deposit base; without recorded
 *  deposits/withdrawals the ratio is undefined — surface a note, not an
 *  empty canvas. */
const profitPctAvailable = computed(() =>
  portfolio.rangeProfit.some((p) => Number(p.netDeposits) > 0),
);

const profitChartOption = computed(() => {
  const points = portfolio.rangeProfit;
  const isPct = profitMode.value === "pct";
  const data = points.map((p) => {
    if (!isPct) return Number(p.profit);
    const base = Number(p.netDeposits);
    return base > 0 ? (Number(p.profit) / base) * 100 : null;
  });
  const fmt = (v: number): string =>
    isPct ? `${v.toFixed(1)}%` : formatCompactNumber(v, ui.localeTag);
  return {
    grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
    tooltip: { trigger: "axis", valueFormatter: (v: number) => fmt(v) },
    xAxis: {
      type: "category",
      data: points.map((p) => p.date),
      boundaryGap: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        fontSize: 10,
        color: axisColor.value,
        hideOverlap: true,
        showMinLabel: true,
        showMaxLabel: true,
        formatter: (v: string) => (v.length === 10 ? `${v.slice(8, 10)}.${v.slice(5, 7)}` : v),
      },
    },
    yAxis: {
      type: "value",
      axisLabel: { fontSize: 10, color: axisColor.value, formatter: (v: number) => fmt(v) },
      splitLine: { lineStyle: { color: gridColor.value } },
    },
    series: [
      {
        type: "line",
        showSymbol: false,
        data,
        lineStyle: { width: 2.5, color: "#0a84ff" },
      },
    ],
  };
});

// Fetch IMOEX closes whenever the chart's anchor date changes (Dexie-cached,
// same-day TTL; the store dedupes concurrent loads and never throws).
watch(
  () => portfolio.rangeHistory[0]?.date,
  () => {
    void portfolio.ensureBenchmark();
  },
  { immediate: true },
);

// Resolve sector codes for held positions (ISS indices → code, permanently
// cached in Dexie meta; store dedupes and never throws — unresolved tickers
// simply fall into the "other" pie slice).
watch(
  () => portfolio.positions.map((p) => p.ticker).join(","),
  () => {
    void portfolio.ensureSectors();
  },
  { immediate: true },
);

// --- gainers / losers (transient, from the last quote refresh) ----------------
const hasMovers = computed(
  () => portfolio.movers.gainers.length > 0 || portfolio.movers.losers.length > 0,
);

function openMover(ticker: string): void {
  const pos = portfolio.positions.find((p) => p.ticker === ticker);
  if (pos) openAsset(pos);
}

// --- dividends (Snowball parity, phase 2) ----------------------------------------
const cal = useCalendarStore();

/** Year filter for the received-dividend sections below: null = all time. */
const divYear = ref<number | null>(null);

/** Received dividends inside the selected year (display currency, tax-mode aware). */
const divScopedEvents = computed(() =>
  divYear.value === null
    ? cal.dividendEvents
    : cal.dividendEvents.filter((ev) => ev.date.startsWith(String(divYear.value))),
);

/** Years that have received dividends, newest first — dropdown options. */
const divYears = computed<number[]>(() => {
  const years = new Set<string>();
  for (const ev of cal.dividendEvents) years.add(ev.date.slice(0, 4));
  return [...years].map(Number).sort((a, b) => b - a);
});

/** Scoped dividend sum as a decimal string (money-as-string invariant). */
const divScopedTotal = computed<PyDecimal>(() => {
  let sum = pyDecimal("0");
  for (const ev of divScopedEvents.value) sum = pyAdd(sum, parseDec(ev.amount) ?? pyDecimal("0"));
  return sum;
});

/** Scoped received dividends grouped by month (display currency, tax-mode aware). */
const dividendByMonth = computed<Array<[string, number]>>(() => {
  const byMonth = new Map<string, number>();
  for (const ev of divScopedEvents.value) {
    const key = ev.date.slice(0, 7);
    byMonth.set(key, (byMonth.get(key) ?? 0) + Number(ev.amount));
  }
  // Last 12 months with data — older months fall off the chart.
  return [...byMonth.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-12);
});

/** Average payout per paying month (decimal string). */
const divScopedAvg = computed<string>(() => {
  const months = dividendByMonth.value.length;
  return months === 0
    ? pyStr(pyDecimal("0"))
    : pyStr(pyDiv(divScopedTotal.value, pyDecimal(String(months))));
});

/** Scoped dividends aggregated by ticker, top 8 by total + share of the period. */
const divTopPayers = computed<Array<{ ticker: string; name: string; amount: string; share: string | null }>>(() => {
  const byTicker = new Map<string, { name: string; total: PyDecimal }>();
  for (const ev of divScopedEvents.value) {
    const cur = byTicker.get(ev.ticker) ?? { name: ev.name, total: pyDecimal("0") };
    cur.total = pyAdd(cur.total, parseDec(ev.amount) ?? pyDecimal("0"));
    byTicker.set(ev.ticker, cur);
  }
  const sorted = [...byTicker.entries()].sort((a, b) => pyCmp(b[1].total, a[1].total));
  const grand = divScopedTotal.value;
  const positive = pyCmp(grand, pyDecimal("0")) > 0;
  return sorted.slice(0, 8).map(([ticker, row]) => ({
    ticker,
    name: row.name,
    amount: pyStr(row.total),
    share: positive
      ? formatAmount(pyStr(pyDiv(pyMul(row.total, pyDecimal("100")), grand)), ui.localeTag)
      : null,
  }));
});

function monthAxisLabel(month: string): string {
  const d = toLocalDate(`${month}-01`);
  const mm = new Intl.DateTimeFormat(ui.localeTag, { month: "short" }).format(d);
  // Year suffix on January keeps the axis unambiguous across year boundaries.
  return d.getMonth() === 0 ? `${mm} ${String(d.getFullYear()).slice(2)}` : mm;
}

const dividendChartOption = computed(() => ({
  grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
  tooltip: {
    trigger: "axis",
    valueFormatter: (v: number) => formatMoney(String(v), ui.displayCurrency, ui.localeTag, 0),
  },
  xAxis: {
    type: "category",
    data: dividendByMonth.value.map(([m]) => m),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      hideOverlap: true,
      formatter: monthAxisLabel,
    },
  },
  yAxis: {
    type: "value",
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      formatter: (v: number) =>
        formatCompactNumber(v, ui.localeTag),
    },
    splitLine: { lineStyle: { color: gridColor.value } },
  },
  series: [
    {
      type: "bar",
      data: dividendByMonth.value.map(([, total]) => total),
      itemStyle: { color: "#30d158", borderRadius: [3, 3, 0, 0] },
      barMaxWidth: 24,
    },
  ],
}));

/** Forecast dividends per ticker (top 8) + the full total. */
const forecastTop = computed(() => portfolio.forecast.items.slice(0, 8));

const forecastChartOption = computed(() => ({
  grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
  tooltip: {
    trigger: "axis",
    valueFormatter: (v: number) => formatMoney(String(v), ui.displayCurrency, ui.localeTag, 0),
  },
  xAxis: {
    type: "category",
    data: forecastTop.value.map((i) => i.ticker),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      hideOverlap: true,
      formatter: (v: string) => (v.length > 7 ? `${v.slice(0, 6)}…` : v),
    },
  },
  yAxis: {
    type: "value",
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      formatter: (v: number) =>
        formatCompactNumber(v, ui.localeTag),
    },
    splitLine: { lineStyle: { color: gridColor.value } },
  },
  series: [
    {
      type: "bar",
      data: forecastTop.value.map((i) => Number(i.forecast)),
      itemStyle: { color: "#0a84ff", borderRadius: [3, 3, 0, 0] },
      barMaxWidth: 24,
    },
  ],
}));

// --- passive-income mix + forecast yield (Snowball divs parity) -----------------

/** Forecast share per asset: top 8 + an "other" slice for the donut. */
const forecastDonutItems = computed(() => {
  const items = portfolio.forecast.items;
  const slices = items.slice(0, 8).map((i) => ({ name: i.ticker, value: Number(i.forecast) }));
  const rest = items.slice(8).reduce((sum, i) => sum + Number(i.forecast), 0);
  if (rest > 0) slices.push({ name: t("portfolio.otherType"), value: rest });
  return slices;
});

const forecastDonutOption = computed(() => ({
  tooltip: {
    trigger: "item",
    valueFormatter: (v: number) => formatMoney(String(v), ui.displayCurrency, ui.localeTag),
  },
  legend: {
    bottom: 0,
    type: "scroll",
    icon: "circle",
    itemWidth: 8,
    itemHeight: 8,
    textStyle: { fontSize: 11, color: axisColor.value },
  },
  series: [
    {
      type: "pie",
      radius: ["48%", "70%"],
      center: ["50%", "42%"],
      color: PIE_COLORS,
      itemStyle: { borderRadius: 6, padAngle: 1 },
      label: { show: false },
      emphasis: { scale: true, scaleSize: 4 },
      data: forecastDonutItems.value,
    },
  ],
}));

/** Forecast yield per asset: forecast ÷ market value × 100 (top 8 by forecast). */
const forecastYieldItems = computed(() => {
  const mvByTicker = new Map<string, number>();
  for (const p of portfolio.positions) {
    if (p.market_value === null) continue;
    const key = p.ticker.toUpperCase();
    mvByTicker.set(key, (mvByTicker.get(key) ?? 0) + Number(moneyDecimal(p.market_value)));
  }
  const out: Array<{ name: string; value: number }> = [];
  for (const i of portfolio.forecast.items.slice(0, 8)) {
    const mv = mvByTicker.get(i.ticker.toUpperCase()) ?? 0;
    if (mv <= 0) continue;
    out.push({ name: i.ticker, value: Number(moneyDecimal(i.forecast).div(mv).mul(100)) });
  }
  return out;
});

const forecastYieldChartOption = computed(() => ({
  grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
  tooltip: {
    trigger: "axis",
    valueFormatter: (v: number) => `${formatAmount(v.toFixed(2), ui.localeTag)}%`,
  },
  xAxis: {
    type: "category",
    data: forecastYieldItems.value.map((i) => i.name),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      hideOverlap: true,
      formatter: (v: string) => (v.length > 7 ? `${v.slice(0, 6)}…` : v),
    },
  },
  yAxis: {
    type: "value",
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      formatter: (v: number) => `${formatAmount(v.toFixed(0), ui.localeTag)}%`,
    },
    splitLine: { lineStyle: { color: gridColor.value } },
  },
  series: [
    {
      type: "bar",
      data: forecastYieldItems.value.map((i) => i.value),
      itemStyle: { color: "#30d158", borderRadius: [3, 3, 0, 0] },
      barMaxWidth: 24,
    },
  ],
}));

// --- risk metrics vs IMOEX (phase 5) -------------------------------------------
// All fields null until the range has ≥ 2 points (vol/Sharpe need ≥ 3).
const hasRiskMetrics = computed(() => {
  const m = portfolio.riskMetrics;
  return (
    m.totalReturnPct !== null ||
    m.benchmarkReturnPct !== null ||
    m.alphaPct !== null ||
    m.annualVolPct !== null ||
    m.sharpe !== null ||
    m.maxDrawdownPct !== null
  );
});

function pctText(value: string | null, digits = 1): string | null {
  return value === null ? null : formatAmount(Number(value).toFixed(digits), ui.localeTag);
}

/** Signed percent ("+12.3%") for return-style metrics; null passes through. */
function signedPctText(value: string | null, digits = 1): string | null {
  if (value === null) return null;
  const sign = moneyDecimal(value).gt(0) ? "+" : "";
  return `${sign}${pctText(value, digits)}%`;
}

// --- dividend reliability + growth-by-year (phase 5) ----------------------------
const divHistory = computed(() => portfolio.dividendHistory);

const trendPillClass = computed(() => {
  const trend = divHistory.value.trend;
  if (trend === "up") return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
  if (trend === "down") return "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300";
  return "bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300";
});

const divHistoryChartOption = computed(() => ({
  grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
  tooltip: {
    trigger: "axis",
    valueFormatter: (v: number) => formatMoney(String(v), ui.displayCurrency, ui.localeTag, 0),
  },
  xAxis: {
    type: "category",
    data: divHistory.value.years.map((y) => String(y.year)),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { fontSize: 10, color: axisColor.value, hideOverlap: true },
  },
  yAxis: {
    type: "value",
    axisLabel: {
      fontSize: 10,
      color: axisColor.value,
      formatter: (v: number) =>
        formatCompactNumber(v, ui.localeTag),
    },
    splitLine: { lineStyle: { color: gridColor.value } },
  },
  series: [
    {
      type: "bar",
      data: divHistory.value.years.map((y) => Number(y.total)),
      itemStyle: { color: "#ffd60a", borderRadius: [3, 3, 0, 0] },
      barMaxWidth: 24,
    },
  ],
}));

// --- allocation pie (market value by ticker) -------------------------------------
// Allocation grouping: by ticker (default), by account, by asset type, by
// sector (ISS sector index), by country (manual tag) or by instrument currency.
// Each mode is offered only when it adds information (>= 2 slices).
type AllocMode = "ticker" | "account" | "type" | "sector" | "country" | "currency";
const allocMode = ref<AllocMode>("ticker");
/** Pie basis: market value (default) or invested amount (position cost). */
const allocByCost = ref(false);

/** Position value under the current basis (0 when unavailable). */
function allocBasisValue(p: PositionOut): number {
  if (allocByCost.value) return Number(moneyDecimal(p.cost));
  if (p.market_value === null) return 0;
  return Number(moneyDecimal(p.market_value));
}

const allocTickerItems = computed(() =>
  portfolio.positions
    .map((p) => ({ name: p.ticker, value: allocBasisValue(p) }))
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value),
);

const allocAccountItems = computed(() =>
  portfolio.perBroker
    .map((b) => ({
      name: data.accountById.get(b.account_id)?.name ?? b.currency,
      value: Number(moneyDecimal(allocByCost.value ? b.remaining_cost : b.equity)),
    }))
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value),
);

const allocTypeItems = computed(() =>
  groupSlices((p) => p.type_name ?? "", t("portfolio.otherType")),
);

/** Sector label for a position: record sector → ISS-resolved code → "" (other). */
function sectorLabel(pos: PositionOut): string {
  const raw = pos.sector;
  if (raw !== null && raw.trim() !== "") return raw.trim();
  const code = portfolio.sectorByTicker.get(pos.ticker.toUpperCase());
  if (code === null || code === undefined) return "";
  return t(`sectors.${code}`);
}

function groupSlices(
  keyOf: (p: PositionOut) => string,
  fallback: string,
): Array<{ name: string; value: number }> {
  const groups = new Map<string, number>();
  for (const p of portfolio.positions) {
    const value = allocBasisValue(p);
    if (!(value > 0)) continue;
    const key = keyOf(p).trim() || fallback;
    groups.set(key, (groups.get(key) ?? 0) + value);
  }
  return [...groups.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

const allocSectorItems = computed(() =>
  groupSlices((p) => sectorLabel(p), t("portfolio.otherType")),
);

const allocCountryItems = computed(() =>
  groupSlices(
    (p) => data.instrumentByTicker.get(p.ticker.toUpperCase())?.country ?? "",
    t("portfolio.otherType"),
  ),
);

const allocCurrencyItems = computed(() =>
  groupSlices(
    (p) => data.instrumentByTicker.get(p.ticker.toUpperCase())?.currency ?? "",
    t("portfolio.otherType"),
  ),
);

// Availability is gated on the actual (scope-filtered) data, not on broker
// counts: a single-broker scope yields a 1-slice account pie, which adds nothing.
// Dimension pies (sector/country/currency) also stay hidden while everything
// collapses into one slice — e.g. sectors still loading or all tagged "other".
const availableModes = computed<AllocMode[]>(() => {
  const modes: AllocMode[] = [];
  if (allocTickerItems.value.length > 0) modes.push("ticker");
  if (allocAccountItems.value.length > 1) modes.push("account");
  if (allocTypeItems.value.length > 1) modes.push("type");
  if (allocSectorItems.value.length > 1) modes.push("sector");
  if (allocCountryItems.value.length > 1) modes.push("country");
  if (allocCurrencyItems.value.length > 1) modes.push("currency");
  return modes;
});

// Fall back to the first data-backed mode so the card never hides a grouping
// that does have slices (e.g. all prices missing → ticker empty, account usable).
const effectiveAllocMode = computed<AllocMode>(() =>
  availableModes.value.includes(allocMode.value)
    ? allocMode.value
    : (availableModes.value[0] ?? "ticker"),
);

const allocOptions = computed<Array<{ value: AllocMode; label: string }>>(() =>
  availableModes.value.map((m) => ({ value: m, label: t(`portfolio.by_${m}`) })),
);

const allocationData = computed(() => {
  switch (effectiveAllocMode.value) {
    case "account":
      return allocAccountItems.value;
    case "type":
      return allocTypeItems.value;
    case "sector":
      return allocSectorItems.value;
    case "country":
      return allocCountryItems.value;
    case "currency":
      return allocCurrencyItems.value;
    default:
      return allocTickerItems.value;
  }
});

const pieOption = computed(() => {
  const items = allocationData.value;
  return {
    tooltip: {
      trigger: "item",
      valueFormatter: (v: number) =>
        formatMoney(String(v), ui.displayCurrency, ui.localeTag),
    },
    legend: {
      bottom: 0,
      type: "scroll",
      icon: "circle",
      itemWidth: 8,
      itemHeight: 8,
      textStyle: { fontSize: 11, color: axisColor.value },
    },
    series: [
      {
        type: "pie",
        radius: ["48%", "70%"],
        center: ["50%", "42%"],
        color: PIE_COLORS,
        itemStyle: { borderRadius: 6, padAngle: 1 },
        label: { show: false },
        emphasis: { scale: true, scaleSize: 4 },
        data: items,
      },
    ],
  };
});

const hasPie = computed(() => allocationData.value.length > 0);

// --- positions list with search ---------------------------------------------------
const filteredPositions = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = portfolio.positions;
  if (!q) return list;
  return list.filter((p) =>
    p.ticker.toLowerCase().includes(q) ||
    (p.name ?? "").toLowerCase().includes(q) ||
    (p.isin ?? "").toLowerCase().includes(q),
  );
});

const summaryCurrency = computed(() => portfolio.perBroker[0]?.currency ?? ui.displayCurrency);

const unrealizedPct = computed<string | null>(() => {
  const cost = moneyDecimal(portfolio.totals.remaining_cost);
  if (cost.isZero()) return null;
  return moneyDecimal(portfolio.totals.unrealized).div(cost).mul(100).toFixed(1);
});

function pctClass(value: string | null): string {
  if (value === null) return "text-gray-400";
  return moneyDecimal(value).gt(0)
    ? "text-green-600 dark:text-green-400"
    : "text-red-600 dark:text-red-400";
}

// --- sorting, quick-add, asset navigation (Snowball parity, phase 3) -------------
type SortKey = "market_value" | "cost" | "unrealized" | "div_yield" | "name";
const sortKey = ref<SortKey>("market_value");

/** dividends / remaining cost, as a percent string ("12.34") or null when undefined. */
function divYieldOf(pos: PositionOut): string | null {
  const cost = moneyDecimal(pos.cost);
  if (cost.isZero()) return null;
  return moneyDecimal(pos.dividends).div(cost).mul(100).toFixed(2);
}

const sortedPositions = computed(() => {
  const list = [...filteredPositions.value];
  if (sortKey.value === "name") {
    list.sort((a, b) => (a.name ?? a.ticker).localeCompare(b.name ?? b.ticker));
    return list;
  }
  if (sortKey.value === "div_yield") {
    // Null yields (zero cost) sort last in both directions.
    list.sort((a, b) => {
      const ay = divYieldOf(a);
      const by = divYieldOf(b);
      if (ay === null && by === null) return 0;
      if (ay === null) return 1;
      if (by === null) return -1;
      return moneyDecimal(by).minus(moneyDecimal(ay)).toNumber();
    });
    return list;
  }
  // Numeric columns: nulls last, descending (money columns default desc).
  const pick = (p: PositionOut): string | null =>
    sortKey.value === "market_value"
      ? p.market_value
      : sortKey.value === "cost"
        ? p.cost
        : p.unrealized;
  list.sort((a, b) => {
    const av = pick(a);
    const bv = pick(b);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    return moneyDecimal(bv).minus(moneyDecimal(av)).toNumber();
  });
  return list;
});

function quickAdd(type: OperationType): void {
  opInitialType.value = type;
  opSheetOpen.value = true;
}

function openAsset(pos: PositionOut): void {
  router.push(`/asset/${encodeURIComponent(pos.isin ?? pos.ticker)}`);
}

/** Positions without a price — the overview banner links each one to its
    asset page (the manual-price escape hatch lives there). */
const missingPricePositions = computed(() => portfolio.positions.filter((p) => p.missing_price));

/** Display-currency toggle: RUB/USD baseline (React-parity fixed toggle) plus
    account currencies and the current pick. The baseline must be fixed — deriving
    options from the current pick alone hides e.g. USD after switching to RUB. */
const currencyOptions = computed<Array<{ value: string; label: string }>>(() => {
  const set = new Set<string>(["RUB", "USD"]);
  for (const acc of data.brokerAccounts) set.add(acc.currency);
  set.add(ui.displayCurrency);
  return [...set].sort().map((c) => ({ value: c, label: c }));
});

const sortOptions = computed<Array<{ value: SortKey; label: string }>>(() => [
  { value: "market_value", label: t("portfolio.sortMarketValue") },
  { value: "cost", label: t("portfolio.sortCost") },
  { value: "unrealized", label: t("portfolio.sortUnrealized") },
  { value: "div_yield", label: t("portfolio.sortDivYield") },
  { value: "name", label: t("portfolio.sortName") },
]);

// --- filter sheet ------------------------------------------------------------------
// Broker + sort + show-sold live in one sheet; active ones show as removable
// chips inline. Display currency stays in the positions toolbar: it's a global
// setting (Settings › Data too), not a portfolio facet.
const filtersOpen = ref(false);
const activeFilterCount = computed(
  () =>
    (portfolio.activeBrokerId !== null ? 1 : 0) +
    (sortKey.value !== "market_value" ? 1 : 0) +
    (portfolio.showSold ? 1 : 0),
);
const activeBrokerName = computed(() =>
  portfolio.activeBrokerId
    ? (portfolio.brokers.find((b) => b.id === portfolio.activeBrokerId)?.name ?? "")
    : "",
);
const activeSortLabel = computed(
  () => sortOptions.value.find((o) => o.value === sortKey.value)?.label ?? "",
);
function resetFilters(): void {
  portfolio.setBroker(null);
  sortKey.value = "market_value";
  portfolio.showSold = false;
}

// --- URL sync: view state lives in the query (bookmarkable views) -------------
const route = useRoute();

const qTab = qStr(route.query, "tab");
if (qTab === "dividends" || qTab === "report") activeTab.value = qTab;
const qSort = qStr(route.query, "sort");
if (qSort === "cost" || qSort === "unrealized" || qSort === "div_yield" || qSort === "name") {
  sortKey.value = qSort;
}
if (qStr(route.query, "sold") === "1") portfolio.showSold = true;
const qBroker = qStr(route.query, "broker");
if (qBroker !== null && portfolio.brokers.some((b) => b.id === qBroker)) portfolio.setBroker(qBroker);

watch(
  [activeTab, sortKey, () => portfolio.showSold, () => portfolio.activeBrokerId],
  ([tab, sort, sold, broker]) => {
    router.replace({
      path: route.path,
      query: mergeQuery(route.query, {
        tab: tab === "overview" ? null : tab,
        sort: sort === "market_value" ? null : sort,
        sold: sold ? "1" : null,
        broker,
      }),
    });
  },
);

const quickAddTypes = computed<Array<{ value: OperationType; label: string }>>(() => [
  { value: "buy", label: t("portfolio.quickBuy") },
  { value: "sell", label: t("portfolio.quickSell") },
  { value: "dividend", label: t("portfolio.quickDividend") },
  { value: "deposit", label: t("portfolio.quickDeposit") },
  { value: "withdrawal", label: t("portfolio.quickWithdrawal") },
]);

function weightText(pos: PositionOut): string | null {
  if (pos.weight === null) return null;
  return `${formatAmount(moneyDecimal(pos.weight).mul(100).toFixed(1), ui.localeTag)}%`;
}
</script>

<template>
  <div>
    <Navbar :title="t('tabs.portfolio')" />
    <AsOfBar />

    <div v-if="data.brokerAccounts.length === 0" class="pt-8">
      <EmptyState :message="t('portfolio.noAccounts')" />
    </div>

    <main v-else class="space-y-4 px-4 pb-8 pt-3">
      <!-- Filter trigger + removable chips for active filters; quote refresh
           stays pinned right (it's an action, not a filter). -->
      <div class="flex items-center gap-2 px-1 py-1">
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <FilterChip :active="activeFilterCount > 0" @click="filtersOpen = true">
            {{
              activeFilterCount > 0
                ? t("filters.active", { count: activeFilterCount })
                : t("filters.title")
            }}
          </FilterChip>
          <ActiveFilterChip
            v-if="portfolio.activeBrokerId"
            :name="activeBrokerName"
            @remove="portfolio.setBroker(null)"
          />
          <ActiveFilterChip
            v-if="sortKey !== 'market_value'"
            :name="activeSortLabel"
            @remove="sortKey = 'market_value'"
          />
          <ActiveFilterChip
            v-if="portfolio.showSold"
            :name="t('portfolio.showSold')"
            @remove="portfolio.showSold = false"
          />
        </div>
        <button
          v-if="prices.quoteTargets.length > 0"
          type="button"
          class="icon-btn icon-btn-blue shrink-0"
          :disabled="prices.quoteStatus === 'running'"
          :aria-label="t('portfolio.refreshPrices')"
          @click="prices.refreshQuotes()"
        >
          <svg
            viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
            :class="{ 'animate-spin': prices.quoteStatus === 'running' }"
          >
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.65 4.36A9 9 0 0 0 20.49 15" />
          </svg>
        </button>
      </div>
      <p
        v-if="prices.quoteStatus === 'running' && prices.quoteProgress"
        class="px-1 text-xs text-gray-500 dark:text-gray-400"
      >
        {{
          t("portfolio.refreshing", {
            done: prices.quoteProgress.done,
            total: prices.quoteProgress.total,
          })
        }}
      </p>

      <!-- Section tabs (local state — no routing changes) -->
      <div class="px-1">
        <SegmentedControl v-model="activeTab" :options="tabOptions" />
      </div>

      <!-- ============ Обзор ============ -->
      <template v-if="activeTab === 'overview'">
      <!-- Stat cards: value / profit / passive income % / yield -->
      <section class="stats-grid grid grid-cols-2 gap-3">
        <div class="card p-3">
          <div class="label">{{ t("portfolio.marketValue") }}</div>
          <div class="mt-1 text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            {{ formatMoney(portfolio.totals.market_value, ui.displayCurrency, ui.localeTag) }}
          </div>
        </div>
        <div class="card p-3">
          <div class="label">{{ t("portfolio.statProfit") }}</div>
          <div class="mt-1 text-sm font-semibold tabular-nums" :class="pctClass(portfolio.profit)">
            {{ formatMoney(portfolio.profit, ui.displayCurrency, ui.localeTag) }}
          </div>
        </div>
        <div class="card p-3">
          <div class="label">{{ t("portfolio.statPassiveYield") }}</div>
          <div class="mt-1 text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            <span v-if="portfolio.passiveYieldPct !== null">
              {{ formatAmount(Number(portfolio.passiveYieldPct).toFixed(2), ui.localeTag) }}%
            </span>
            <span v-else class="text-gray-400">—</span>
          </div>
        </div>
        <div class="card p-3">
          <div class="label">{{ t("portfolio.statYield") }}</div>
          <div
            class="mt-1 text-sm font-semibold tabular-nums"
            :class="portfolio.xirr !== null ? pctClass(String(portfolio.xirr * 100)) : 'text-gray-400'"
          >
            <span v-if="portfolio.xirr !== null">
              {{ formatAmount((portfolio.xirr * 100).toFixed(1), ui.localeTag) }}%
            </span>
            <span v-else>—</span>
          </div>
          <p v-if="portfolio.xirr === null" class="mt-1 text-[11px] text-gray-400 dark:text-gray-500">
            {{ t("portfolio.xirrHint") }}
          </p>
        </div>
      </section>

      <div
        v-if="missingPricePositions.length > 0"
        class="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
      >
        {{ t("portfolio.missingPricesFor") }}
        <button
          v-for="pos in missingPricePositions"
          :key="pos.ticker"
          type="button"
          class="ml-1.5 font-medium text-amber-800 underline underline-offset-2 dark:text-amber-200"
          @click="openAsset(pos)"
        >
          {{ pos.ticker }}
        </button>
      </div>
      <p
        v-if="prices.quoteResult && prices.quoteResult.fetched > 0 && prices.quoteResult.errors.length === 0"
        class="text-xs text-emerald-600 dark:text-emerald-400"
      >
        {{ t("portfolio.refreshDone", { count: prices.quoteResult.fetched }) }}
      </p>
      <p
        v-if="prices.quoteResult && prices.quoteResult.errors.length > 0"
        class="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
      >
        {{ t("portfolio.refreshErrors", { errors: prices.quoteResult.errors.join("; ") }) }}
      </p>

      <!-- Range segments + custom range pickers (mirrors Capital page) -->
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <SegmentedControl
            :model-value="portfolio.historyRange"
            :options="rangeOptions"
            @update:model-value="portfolio.setHistoryRange($event)"
          />
        </div>
      </div>
      <div
        v-if="portfolio.historyRange === 'custom'"
        class="flex items-center justify-center gap-2"
      >
        <DatePicker
          compact
          :model-value="portfolio.customFrom"
          :placeholder="t('picker.datePlaceholder')"
          @update:model-value="onCustomFrom"
        />
        <span class="text-xs text-gray-400">–</span>
        <DatePicker
          compact
          :model-value="portfolio.customTo"
          :min="portfolio.customFrom"
          :placeholder="t('picker.datePlaceholder')"
          @update:model-value="onCustomTo"
        />
      </div>

      <!-- Value chart vs IMOEX (both indexed to 100) -->
      <section v-if="hasValueChart" class="card p-3">
        <div class="flex items-center justify-between gap-2 px-1 pb-1.5">
          <span class="label">{{ t("portfolio.valueDynamics") }}</span>
          <span class="flex items-center gap-3 text-[11px] text-gray-500 dark:text-gray-400">
            <span class="flex items-center gap-1">
              <span class="h-1.5 w-1.5 rounded-full bg-[#0a84ff]"></span>
              {{ t("portfolio.chartPortfolio") }}
            </span>
            <span v-if="portfolio.benchmarkSeries !== null" class="flex items-center gap-1">
              <span class="h-0.5 w-3 rounded bg-gray-400"></span>
              IMOEX
            </span>
          </span>
        </div>
        <div class="h-44 w-full">
          <VChart :option="valueChartOption" autoresize />
        </div>
        <p
          v-if="portfolio.benchmarkGap !== null"
          class="px-1 pt-1.5 text-xs font-medium"
          :class="portfolio.benchmarkGap.ahead
            ? 'text-green-600 dark:text-green-400'
            : 'text-red-600 dark:text-red-400'"
        >
          {{
            t(portfolio.benchmarkGap.ahead ? "portfolio.vsBenchAhead" : "portfolio.vsBenchBehind", {
              pct: formatAmount(Number(portfolio.benchmarkGap.pct).toFixed(2), ui.localeTag),
            })
          }}
        </p>
        <p
          v-if="portfolio.benchmarkError !== null"
          class="px-1 pt-1.5 text-xs text-amber-600 dark:text-amber-400"
        >
          {{ portfolio.benchmarkError }}
        </p>
      </section>

      <!-- Profit over time: absolute sum or % of net deposits (toggle) -->
      <section v-if="hasProfitChart" class="card p-3">
        <div class="flex items-center justify-between gap-2 px-1 pb-1.5">
          <span class="label">{{ t("portfolio.profitChart") }}</span>
          <SegmentedControl v-model="profitMode" :options="profitModeOptions" />
        </div>
        <div
          v-if="profitMode === 'pct' && !profitPctAvailable"
          class="px-1 py-8 text-center text-xs text-gray-500 dark:text-gray-400"
        >
          {{ t("portfolio.profitPctUnavailable") }}
        </div>
        <div v-else class="h-44 w-full">
          <VChart :option="profitChartOption" autoresize />
        </div>
      </section>

      <!-- Risk / return metrics vs IMOEX (phase 5) -->
      <section v-if="hasRiskMetrics" class="card p-3">
        <div class="label px-1 pb-2">{{ t("portfolio.riskMetrics") }}</div>
        <dl class="grid grid-cols-3 gap-x-3 gap-y-2 px-1">
          <div v-if="portfolio.riskMetrics.totalReturnPct !== null">
            <dt class="text-[11px] text-gray-500 dark:text-gray-400">{{ t("portfolio.metricReturn") }}</dt>
            <dd class="text-sm font-semibold tabular-nums" :class="pctClass(portfolio.riskMetrics.totalReturnPct)">
              {{ signedPctText(portfolio.riskMetrics.totalReturnPct) }}
            </dd>
          </div>
          <div v-if="portfolio.riskMetrics.benchmarkReturnPct !== null">
            <dt class="text-[11px] text-gray-500 dark:text-gray-400">IMOEX</dt>
            <dd class="text-sm font-semibold tabular-nums" :class="pctClass(portfolio.riskMetrics.benchmarkReturnPct)">
              {{ signedPctText(portfolio.riskMetrics.benchmarkReturnPct) }}
            </dd>
          </div>
          <div v-if="portfolio.riskMetrics.alphaPct !== null">
            <dt class="text-[11px] text-gray-500 dark:text-gray-400">{{ t("portfolio.metricAlpha") }}</dt>
            <dd class="text-sm font-semibold tabular-nums" :class="pctClass(portfolio.riskMetrics.alphaPct)">
              {{ signedPctText(portfolio.riskMetrics.alphaPct) }}
            </dd>
          </div>
          <div v-if="portfolio.riskMetrics.annualVolPct !== null">
            <dt class="text-[11px] text-gray-500 dark:text-gray-400">{{ t("portfolio.metricVol") }}</dt>
            <dd class="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {{ pctText(portfolio.riskMetrics.annualVolPct) }}%
            </dd>
          </div>
          <div v-if="portfolio.riskMetrics.sharpe !== null">
            <dt class="text-[11px] text-gray-500 dark:text-gray-400">Sharpe</dt>
            <dd class="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {{ formatAmount(Number(portfolio.riskMetrics.sharpe).toFixed(2), ui.localeTag) }}
            </dd>
          </div>
          <div v-if="portfolio.riskMetrics.maxDrawdownPct !== null">
            <dt class="text-[11px] text-gray-500 dark:text-gray-400">{{ t("portfolio.metricDrawdown") }}</dt>
            <dd
              class="text-sm font-semibold tabular-nums"
              :class="moneyDecimal(portfolio.riskMetrics.maxDrawdownPct).gt(0)
                ? 'text-red-600 dark:text-red-400'
                : 'text-gray-400'"
            >
              {{ pctText(portfolio.riskMetrics.maxDrawdownPct) }}%
            </dd>
          </div>
        </dl>
      </section>

      <!-- Top gainers / losers (transient, from the last quote refresh) -->
      <section v-if="hasMovers" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div v-if="portfolio.movers.gainers.length > 0" class="card p-3">
          <div class="label">{{ t("portfolio.gainers") }}</div>
          <ul class="mt-2 space-y-1.5">
            <li
              v-for="m in portfolio.movers.gainers"
              :key="m.ticker"
              role="button"
              tabindex="0"
              class="flex cursor-pointer items-center justify-between gap-2"
              @click="openMover(m.ticker)"
              @keydown.enter.prevent="openMover(m.ticker)"
              @keydown.space.prevent="openMover(m.ticker)"
            >
              <span class="min-w-0 truncate text-xs font-medium text-gray-900 dark:text-gray-100">
                {{ m.ticker }}
              </span>
              <span class="delta-pill delta-up shrink-0 tabular-nums">
                +{{ formatAmount(m.change.toFixed(2), ui.localeTag) }}%
              </span>
            </li>
          </ul>
        </div>
        <div v-if="portfolio.movers.losers.length > 0" class="card p-3">
          <div class="label">{{ t("portfolio.losers") }}</div>
          <ul class="mt-2 space-y-1.5">
            <li
              v-for="m in portfolio.movers.losers"
              :key="m.ticker"
              role="button"
              tabindex="0"
              class="flex cursor-pointer items-center justify-between gap-2"
              @click="openMover(m.ticker)"
              @keydown.enter.prevent="openMover(m.ticker)"
              @keydown.space.prevent="openMover(m.ticker)"
            >
              <span class="min-w-0 truncate text-xs font-medium text-gray-900 dark:text-gray-100">
                {{ m.ticker }}
              </span>
              <span class="delta-pill delta-down shrink-0 tabular-nums">
                {{ formatAmount(m.change.toFixed(2), ui.localeTag) }}%
              </span>
            </li>
          </ul>
        </div>
      </section>
      </template>

      <!-- ============ Дивиденды ============ -->
      <template v-if="activeTab === 'dividends'">
      <p v-if="cal.dividendEvents.length === 0" class="px-1 text-xs text-gray-400">
        {{ t("portfolio.dividendsEmpty") }}
      </p>

      <div v-if="cal.dividendEvents.length > 0" class="chart-row">
      <!-- Dividends received per month (display currency, tax-mode aware) -->
      <section v-if="dividendByMonth.length > 0" class="card p-3">
        <div class="flex items-center justify-between gap-2 px-1 pb-1.5">
          <div class="min-w-0">
            <div class="label">{{ t("portfolio.dividendsByMonth") }}</div>
            <div class="mt-0.5 text-xs tabular-nums text-gray-500 dark:text-gray-400">
              {{
                t("portfolio.divPeriodTotal", {
                  sum: formatMoney(pyStr(divScopedTotal), ui.displayCurrency, ui.localeTag),
                })
              }}
              ·
              {{
                t("portfolio.divPeriodAvg", {
                  avg: formatMoney(divScopedAvg, ui.displayCurrency, ui.localeTag),
                })
              }}
            </div>
          </div>
          <select
            v-if="divYears.length > 1"
            v-model="divYear"
            class="shrink-0"
            :class="selectClass"
            :aria-label="t('portfolio.divYear')"
          >
            <option :value="null">{{ t("portfolio.divAllTime") }}</option>
            <option v-for="y in divYears" :key="y" :value="y">{{ y }}</option>
          </select>
        </div>
        <div class="h-40 w-full">
          <VChart :option="dividendChartOption" autoresize />
        </div>
      </section>

      <!-- Received dividends by ticker (selected period, Snowball list parity) -->
      <section v-if="divTopPayers.length > 0" class="card p-3">
        <div class="label px-1 pb-1">{{ t("portfolio.divByTicker") }}</div>
        <ul class="mt-1 space-y-1.5 px-1 pb-0.5">
          <li
            v-for="row in divTopPayers"
            :key="row.ticker"
            class="flex items-center justify-between gap-2"
          >
            <span class="min-w-0 truncate text-xs font-medium text-gray-900 dark:text-gray-100">
              {{ row.ticker }}
              <span class="font-normal text-gray-400 dark:text-gray-500">· {{ row.name }}</span>
            </span>
            <span class="shrink-0 text-xs tabular-nums text-gray-700 dark:text-gray-200">
              {{ formatMoney(row.amount, ui.displayCurrency, ui.localeTag) }}
              <span v-if="row.share !== null" class="text-gray-400 dark:text-gray-500">
                ({{ row.share }}%)
              </span>
            </span>
          </li>
        </ul>
      </section>

      <!-- Dividend forecast for held positions -->
      <section v-if="forecastTop.length > 0" class="card p-3">
        <div class="flex items-baseline justify-between gap-2 px-1 pb-1.5">
          <span class="label">{{ t("portfolio.dividendForecast") }}</span>
          <span class="text-xs tabular-nums text-gray-500 dark:text-gray-400">
            {{ formatMoney(portfolio.forecast.total, ui.displayCurrency, ui.localeTag) }}
          </span>
        </div>
        <div class="h-40 w-full">
          <VChart :option="forecastChartOption" autoresize />
        </div>
      </section>

      <!-- Passive-income mix: forecast share per asset (Snowball divs parity) -->
      <section v-if="forecastDonutItems.length > 0" class="card p-3">
        <div class="label px-1 pb-1.5">{{ t("portfolio.passiveMix") }}</div>
        <div class="h-44 w-full">
          <VChart :option="forecastDonutOption" autoresize />
        </div>
      </section>

      <!-- Forecast dividend yield per asset -->
      <section v-if="forecastYieldItems.length > 0" class="card p-3">
        <div class="label px-1 pb-1.5">{{ t("portfolio.forecastYield") }}</div>
        <div class="h-40 w-full">
          <VChart :option="forecastYieldChartOption" autoresize />
        </div>
      </section>

      <!-- Dividend reliability + growth by year (phase 5) -->
      <section v-if="divHistory.years.length > 0" class="card p-3">
        <div class="flex items-center justify-between gap-2 px-1 pb-1.5">
          <span class="label">{{ t("portfolio.dividendHistory") }}</span>
          <span class="flex items-center gap-2">
            <span
              v-if="divHistory.trend !== null"
              class="rounded-full px-2 py-0.5 text-[10px] font-medium"
              :class="trendPillClass"
            >
              {{ t(`portfolio.growth_${divHistory.trend}`) }}
            </span>
            <span
              class="flex items-center gap-1"
              :aria-label="t('portfolio.divRating', { rating: divHistory.rating, max: 5 })"
            >
              <span
                v-for="i in 5"
                :key="i"
                class="h-1.5 w-1.5 rounded-full"
                :class="i <= divHistory.rating ? 'bg-amber-400' : 'bg-gray-200 dark:bg-gray-700'"
              ></span>
            </span>
          </span>
        </div>
        <div class="h-32 w-full">
          <VChart :option="divHistoryChartOption" autoresize />
        </div>
      </section>
      </div>
      </template>

      <!-- ============ Обзор (continued) ============ -->
      <template v-if="activeTab === 'overview'">
      <div class="chart-row">
      <!-- Summary details (equity, cash, P/L rows kept from the old hero card) -->
      <section class="card overflow-hidden">
        <dl class="divide-y divide-gray-100 px-4 text-sm dark:divide-gray-800">
          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.equity") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.equity, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.cash") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.cash, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.unrealized") }}</dt>
            <dd class="tabular-nums text-right" :class="pctClass(unrealizedPct)">
              {{ formatMoney(portfolio.totals.unrealized, summaryCurrency, ui.localeTag) }}
              <span v-if="unrealizedPct !== null">
                ({{ moneyDecimal(unrealizedPct).gt(0) ? "+" : "" }}{{ formatAmount(unrealizedPct, ui.localeTag) }}%)
              </span>
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.realized") }}</dt>
            <dd class="tabular-nums text-right" :class="pctClass(portfolio.totals.realized)">
              {{ formatMoney(portfolio.totals.realized, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.dividends") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.dividends, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
        </dl>
      </section>

      <!-- Allocation pie with grouping modes + invested-amount basis toggle -->
      <section v-if="hasPie" class="card p-3">
        <div class="flex items-center justify-between gap-2 px-1 pb-1.5">
          <span class="label">{{ t("portfolio.allocation") }}</span>
          <FilterChip :active="allocByCost" @click="allocByCost = !allocByCost">
            {{ t("portfolio.byInvested") }}
          </FilterChip>
        </div>
        <div v-if="availableModes.length > 1" class="px-1 pb-2">
          <SegmentedControl
            :model-value="effectiveAllocMode"
            :options="allocOptions"
            @update:model-value="allocMode = $event"
          />
        </div>
        <div class="h-52 w-full">
          <VChart :option="pieOption" autoresize />
        </div>
        <!-- Sector lookups can fail (ISS offline) — pie degrades to "other". -->
        <p v-if="portfolio.sectorError !== null" class="px-1 pt-1 text-[11px] text-amber-600 dark:text-amber-400">
          {{ portfolio.sectorError }}
        </p>
      </section>
      </div>

      <!-- Positions -->
      <section v-if="portfolio.positions.length > 0" class="space-y-2">
        <!-- Quick-add (Snowball parity, phase 3): preselected operation sheet -->
        <div class="flex gap-2 overflow-x-auto px-1 py-0.5">
          <FilterChip
            v-for="q in quickAddTypes"
            :key="q.value"
            :active="false"
            @click="quickAdd(q.value)"
          >
            {{ q.label }}
          </FilterChip>
        </div>
        <Searchbar rounded :value="search" :placeholder="t('portfolio.searchPositions')" @input="search = ($event.target as HTMLInputElement).value" @clear="search = ''" />
        <!-- Display currency (global setting); sort + show-sold live in the
             filters sheet above. -->
        <div class="flex flex-wrap items-center gap-2 px-1">
          <SegmentedControl
            :model-value="ui.displayCurrency"
            :options="currencyOptions"
            @update:model-value="ui.setDisplayCurrency($event)"
          />
        </div>
        <div class="card overflow-hidden">
          <div class="pos-head pos-grid label border-b border-gray-100 px-4 py-2.5 dark:border-white/5">
            <span>{{ t("ops.ticker") }}</span>
            <span class="text-right">{{ t("portfolio.quantity") }}</span>
            <span class="text-right">{{ t("ops.price") }}</span>
            <span class="text-right">{{ t("portfolio.weight") }}</span>
            <span class="text-right">{{ t("portfolio.marketValue") }}</span>
          </div>
          <ul class="divide-y divide-gray-100 dark:divide-gray-800">
            <li
              v-for="pos in sortedPositions"
              :key="pos.ticker"
              role="button"
              tabindex="0"
              class="pos-grid flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-gray-50 active:bg-gray-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
              @click="openAsset(pos)"
              @keydown.enter.prevent="openAsset(pos)"
              @keydown.space.prevent="openAsset(pos)"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <TickerAvatar :ticker="pos.ticker" />
                  <span class="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {{ pos.ticker }}
                  </span>
                  <span
                    v-if="pos.missing_price"
                    class="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                  >
                    {{ t("portfolio.noPrice") }}
                  </span>
                </div>
                <div class="pos-sub truncate text-xs text-gray-500 dark:text-gray-400">
                  {{ formatAmount(pos.quantity, ui.localeTag) }} ×
                  {{ pos.price !== null ? formatMoney(pos.price, summaryCurrency, ui.localeTag) : "—" }}
                  <span v-if="weightText(pos)"> · {{ weightText(pos) }}</span>
                </div>
              </div>
              <span class="pos-col text-right text-sm tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatAmount(pos.quantity, ui.localeTag) }}
              </span>
              <span class="pos-col text-right text-sm tabular-nums text-gray-900 dark:text-gray-100">
                {{ pos.price !== null ? formatMoney(pos.price, summaryCurrency, ui.localeTag) : "—" }}
              </span>
              <span class="pos-col text-right text-sm tabular-nums text-gray-500 dark:text-gray-400">
                {{ weightText(pos) ?? "—" }}
              </span>
              <div class="shrink-0 text-right">
                <div class="text-sm tabular-nums text-gray-900 dark:text-gray-100">
                  {{ pos.market_value !== null ? formatMoney(pos.market_value, summaryCurrency, ui.localeTag) : "—" }}
                </div>
                <div
                  v-if="pos.unrealized !== null"
                  class="text-xs tabular-nums"
                  :class="pctClass(pos.unrealized)"
                >
                  {{ formatMoney(pos.unrealized, summaryCurrency, ui.localeTag) }}
                </div>
              </div>
            </li>
          </ul>
          <p
            v-if="sortedPositions.length === 0"
            class="px-4 py-3 text-center text-xs text-gray-400"
          >
            {{ t("portfolio.noSearchResults") }}
          </p>
        </div>
      </section>

      <!-- Empty positions: broker exists but nothing bought yet -->
      <section v-else class="card p-6 text-center">
        <p class="text-sm font-medium text-gray-900 dark:text-gray-100">
          {{ t("portfolio.noPositions") }}
        </p>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {{ t("portfolio.noPositionsHint") }}
        </p>
        <div class="mx-auto mt-3 w-fit">
          <Button small filled rounded @click="router.push('/operations')">
            {{ t("portfolio.goOperations") }}
          </Button>
        </div>
      </section>
      </template>

      <!-- ============ Отчёт ============ -->
      <template v-if="activeTab === 'report'">
        <!-- Stacked on phones (two segments + chip never fit one row); single
             row from sm up — same wrap pattern as the positions toolbar. -->
        <div class="flex flex-wrap items-center gap-2">
          <div class="min-w-0 flex-1 basis-full sm:basis-auto">
            <SegmentedControl
              :model-value="reportGroup"
              :options="reportGroupOptions"
              @update:model-value="reportGroup = $event"
            />
          </div>
          <div class="min-w-0 flex-1 basis-full sm:basis-auto">
            <SegmentedControl
              :model-value="reportPeriod"
              :options="reportPeriodOptions"
              @update:model-value="reportPeriod = $event"
            />
          </div>
          <FilterChip :active="false" @click="exportReport">
            {{ t("portfolio.exportReport") }}
          </FilterChip>
        </div>
        <p v-if="exportError !== null" class="px-1 text-xs text-red-600 dark:text-red-400">
          {{ exportError }}
        </p>
        <p v-if="reportRows.length === 0" class="px-1 text-xs text-gray-400">
          {{ t("portfolio.reportEmpty") }}
        </p>
        <ReportTable v-else :rows="reportRows" :group="reportGroup" />
      </template>
    </main>

    <!-- Portfolio filters: broker / sort / show-sold in one sheet (chips wrap —
         5 sort options never fit a row on a phone). -->
    <BottomSheet :opened="filtersOpen" :title="t('filters.title')" @close="filtersOpen = false">
      <div class="flex flex-col gap-4 p-4">
        <div v-if="brokerChips.length > 1">
          <div class="label mb-2">{{ t("portfolio.broker") }}</div>
          <div class="flex flex-wrap gap-2">
            <FilterChip :active="portfolio.activeBrokerId === null" @click="portfolio.setBroker(null)">
              {{ t("portfolio.allBrokers") }}
            </FilterChip>
            <FilterChip
              v-for="b in brokerChips"
              :key="b.id"
              :active="portfolio.activeBrokerId === b.id"
              @click="portfolio.setBroker(b.id)"
            >
              {{ b.name }}
            </FilterChip>
          </div>
        </div>
        <div>
          <div class="label mb-2">{{ t("portfolio.sort") }}</div>
          <div class="flex flex-wrap gap-2">
            <FilterChip
              v-for="opt in sortOptions"
              :key="opt.value"
              :active="sortKey === opt.value"
              @click="sortKey = opt.value"
            >
              {{ opt.label }}
            </FilterChip>
          </div>
        </div>
        <div>
          <FilterChip :active="portfolio.showSold" @click="portfolio.showSold = !portfolio.showSold">
            {{ t("portfolio.showSold") }}
          </FilterChip>
        </div>
        <div>
          <Button v-if="activeFilterCount > 0" small outline rounded @click="resetFilters()">
            {{ t("filters.reset") }}
          </Button>
        </div>
      </div>
    </BottomSheet>

    <!-- Quick-add: preselected operation type from the button pressed -->
    <OperationSheet
      :opened="opSheetOpen"
      :op="null"
      :initial-type="opInitialType"
      @close="opSheetOpen = false"
    />
  </div>
</template>