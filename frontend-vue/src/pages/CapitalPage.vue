<script setup lang="ts">
/** Tab 1 — Capital dashboard: hero, range segments, history chart, allocation, accounts, recent ops. */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Fab, Navbar } from "konsta/vue";
import VChart from "vue-echarts";
import "@/charts/echarts";
import type { CapitalComponentOut } from "@core/domain/capital";
import { HISTORY_RANGE_OPTIONS, type HistoryRangePreset } from "@core/utils/dateRange";
import { useCapitalStore } from "@/stores/capital";
import { useDataStore } from "@/stores/data";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatCompactNumber, formatMoney, moneyDecimal } from "@/format/money";
import { formatSmartDate } from "@/utils/dates";
import AsOfBar from "@/components/AsOfBar.vue";
import DatePicker from "@/components/DatePicker.vue";
import EmptyState from "@/components/EmptyState.vue";
import OperationSheet from "@/components/OperationSheet.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";

const { t } = useI18n();
const capital = useCapitalStore();
const data = useDataStore();
const ui = useUiStore();

const sheetOpen = ref(false);

const rangeOptions = computed<Array<{ value: HistoryRangePreset; label: string }>>(() =>
  HISTORY_RANGE_OPTIONS.map((opt) => ({ value: opt.value, label: t(`capital.range.${opt.value}`) })),
);

// --- hero delta over the selected history window -----------------------------
const deltaPct = computed<string | null>(() => {
  const pts = capital.history;
  if (pts.length < 2) return null;
  const first = moneyDecimal(pts[0]!.total);
  const last = moneyDecimal(pts[pts.length - 1]!.total);
  // Percent change is meaningless off a zero/negative base (e.g. negative cash
  // before prices were set) — suppress it, same as the KPI deltas below.
  if (!first.gt(0)) return null;
  return last.minus(first).div(first).mul(100).toFixed(1);
});

const deltaPositive = computed(() =>
  deltaPct.value !== null && moneyDecimal(deltaPct.value).gt(0),
);

// --- KPI deltas: latest point vs N days back (history is a daily spine) -------
function kpiDelta(days: number) {
  const pts = capital.history;
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 1 - days];
  if (!last || !prev) return null;
  const from = moneyDecimal(prev.total);
  const to = moneyDecimal(last.total);
  const amount = to.minus(from);
  // Percent change is meaningless off a zero/negative base (e.g. negative cash
  // before prices were set) — suppress it instead of rendering "+-11375%".
  const pct = from.gt(0) ? amount.div(from).mul(100).toFixed(1) : null;
  return { amount: amount.toFixed(2), pct, positive: amount.gt(0) };
}

const dayDelta = computed(() =>
  capital.history.length > 1 ? kpiDelta(1) : null,
);
const monthDelta = computed(() =>
  capital.history.length > 31 ? kpiDelta(30) : null,
);

// --- hero total: animated count-up ------------------------------------------

const heroValue = ref("—");
let heroRaf = 0;
let heroFrom: number | null = null;

watch(
  () => capital.summary?.total ?? null,
  (target) => {
    cancelAnimationFrame(heroRaf);
    if (target === null) {
      heroValue.value = "—";
      heroFrom = null;
      return;
    }
    const currency = capital.summary?.currency ?? "RUB";
    const locale = ui.localeTag;
    const to = Number(target); // money-string → number for animation frames
    // First load counts up from 0; later changes animate from the old total.
    // Evaluate per run: the OS setting can flip mid-session.
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = reduceMotion ? to : (heroFrom ?? 0);
    heroFrom = to;
    if (from === to) {
      heroValue.value = formatMoney(target, currency, locale);
      return;
    }
    const t0 = performance.now();
    const duration = 650;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      const value = from + (to - from) * eased;
      heroValue.value = formatMoney(value, currency, locale);
      if (p < 1) heroRaf = requestAnimationFrame(tick);
    };
    heroRaf = requestAnimationFrame(tick);
  },
  { immediate: true },
);

// Locale/currency/privacy switches re-render the settled total instantly (no replay).
watch([() => ui.localeTag, () => capital.summary?.currency, () => ui.hideAmounts], () => {
  if (!capital.summary) return;
  cancelAnimationFrame(heroRaf);
  heroFrom = Number(capital.summary.total);
  heroValue.value = formatMoney(
    capital.summary.total,
    capital.summary.currency,
    ui.localeTag,
  );
});

onBeforeUnmount(() => cancelAnimationFrame(heroRaf));

// --- shared chart theme ------------------------------------------------------
const axisColor = computed(() => (ui.dark ? "#8b95a5" : "#6b7280"));
const gridColor = computed(() => (ui.dark ? "#232c3a" : "#e5e7eb"));
// iOS system palette for allocation slices.
const PIE_COLORS = ["#0a84ff", "#30d158", "#bf5af2", "#ff9f0a", "#ff375f", "#5e5ce6", "#64d2ff"];

// --- history chart -----------------------------------------------------------
const chartOption = computed(() => {
  const pts = capital.history;
  return {
    grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
    tooltip: {
      trigger: "axis",
      valueFormatter: (v: number) => formatMoney(String(v), capital.summary?.currency ?? "RUB", ui.localeTag),
    },
    xAxis: {
      type: "category",
      data: pts.map((p) => p.date),
      boundaryGap: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        fontSize: 10,
        color: axisColor.value,
        hideOverlap: true,
        // Keep the first/last ticks visible (today on the right edge) while
        // auto-interval hides the middle ones; shorten ISO to dd.MM.
        showMinLabel: true,
        showMaxLabel: true,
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
      {
        type: "line",
        // Straight segments: an event-day jump reads as a slope, not the
        // vertical spike `step: "end"` drew for single-day changes.
        showSymbol: false,
        data: pts.map((p) => Number(p.total)),
        lineStyle: { width: 2.5, color: "#0a84ff" },
        areaStyle: {
          color: {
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
      },
    ],
  };
});

// --- allocation pie (by kind) -------------------------------------------------
const pieOption = computed(() => {
  const byKind = capital.summary?.by_kind ?? {};
  const items = Object.entries(byKind)
    .map(([kind, amount]) => ({ name: t(`kinds.${kind}`, kind), value: Number(amount) }))
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value);
  return {
    tooltip: {
      trigger: "item",
      valueFormatter: (v: number) => formatMoney(String(v), capital.summary?.currency ?? "RUB", ui.localeTag),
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

const hasPie = computed(() => pieOption.value.series[0]!.data.length > 0);

// --- accounts grouped by kind ---------------------------------------------------
const componentsByKind = computed<Array<[string, CapitalComponentOut[]]>>(() => {
  const map = new Map<string, CapitalComponentOut[]>();
  for (const c of capital.summary?.components ?? []) {
    const list = map.get(c.kind);
    if (list) list.push(c);
    else map.set(c.kind, [c]);
  }
  return [...map.entries()];
});

// --- recent operations peek ------------------------------------------------------
const recentOps = computed(() =>
  [...data.operations]
    .sort((a, b) => b.op_date.localeCompare(a.op_date) || b.seq - a.seq)
    .slice(0, 3),
);

function onCustomFrom(value: string | null): void {
  capital.setCustomRange(value, capital.customTo);
}
function onCustomTo(value: string | null): void {
  capital.setCustomRange(capital.customFrom, value);
}

const smartLabels = computed(() => ({ today: t("view.today"), yesterday: t("picker.yesterday") }));
</script>

<template>
  <div>
    <Navbar :title="t('tabs.capital')" />
    <AsOfBar />

    <div v-if="data.accounts.length === 0" class="pt-8">
      <EmptyState />
    </div>

    <main v-else class="stagger-in space-y-4 px-4 pb-28 pt-3">
      <!-- Hero: net worth + window delta -->
      <section class="hero-card p-4">
        <div class="label">{{ t("capital.netWorth") }}</div>
        <div class="hero-value mt-1.5 tabular-nums text-gray-900 dark:text-gray-100">
          {{ heroValue }}
        </div>
        <div v-if="deltaPct !== null" class="mt-2 flex items-center gap-1.5">
          <span class="delta-pill" :class="deltaPositive ? 'delta-up' : 'delta-down'">
            <span class="text-[10px]">{{ deltaPositive ? "▲" : "▼" }}</span>
            {{ deltaPositive ? "+" : "" }}{{ formatAmount(deltaPct, ui.localeTag) }}%
          </span>
          <span class="text-xs text-gray-400 dark:text-gray-500">
            {{ t(`capital.range.${capital.historyRange}`) }}
          </span>
        </div>
      </section>

      <!-- KPI row: day / month movement -->
      <section
        v-if="dayDelta !== null || monthDelta !== null"
        class="grid grid-cols-2 gap-3"
      >
        <div v-if="dayDelta !== null" class="card p-3">
          <div class="label">{{ t("capital.dayDelta") }}</div>
          <div class="mt-1 flex flex-wrap items-center justify-between gap-1.5">
            <span class="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {{ dayDelta.positive ? "+" : "" }}{{ formatMoney(dayDelta.amount, capital.summary?.currency ?? ui.displayCurrency, ui.localeTag) }}
            </span>
            <span
              v-if="dayDelta.pct !== null"
              class="delta-pill"
              :class="dayDelta.positive ? 'delta-up' : 'delta-down'"
            >
              {{ dayDelta.positive ? "+" : "" }}{{ formatAmount(dayDelta.pct, ui.localeTag) }}%
            </span>
          </div>
        </div>
        <div v-if="monthDelta !== null" class="card p-3">
          <div class="label">{{ t("capital.monthDelta") }}</div>
          <div class="mt-1 flex flex-wrap items-center justify-between gap-1.5">
            <span class="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {{ monthDelta.positive ? "+" : "" }}{{ formatMoney(monthDelta.amount, capital.summary?.currency ?? ui.displayCurrency, ui.localeTag) }}
            </span>
            <span
              v-if="monthDelta.pct !== null"
              class="delta-pill"
              :class="monthDelta.positive ? 'delta-up' : 'delta-down'"
            >
              {{ monthDelta.positive ? "+" : "" }}{{ formatAmount(monthDelta.pct, ui.localeTag) }}%
            </span>
          </div>
        </div>
      </section>

      <!-- Range segments -->
      <SegmentedControl
        :model-value="capital.historyRange"
        :options="rangeOptions"
        @update:model-value="capital.setHistoryRange($event)"
      />
      <div
        v-if="capital.historyRange === 'custom'"
        class="flex items-center justify-center gap-2"
      >
        <DatePicker
          compact
          :model-value="capital.customFrom"
          :placeholder="t('picker.datePlaceholder')"
          @update:model-value="onCustomFrom"
        />
        <span class="text-xs text-gray-400">–</span>
        <DatePicker
          compact
          :model-value="capital.customTo"
          :min="capital.customFrom"
          :placeholder="t('picker.datePlaceholder')"
          @update:model-value="onCustomTo"
        />
      </div>

      <div v-if="capital.history.length > 1 || hasPie" class="chart-row">
        <!-- Capital history chart -->
        <section v-if="capital.history.length > 1" class="card p-3">
          <div class="h-44 w-full">
            <VChart :option="chartOption" autoresize />
          </div>
        </section>

        <!-- Allocation by kind -->
        <section v-if="hasPie" class="card p-3">
          <div class="label px-1 pb-1.5">{{ t("capital.allocation") }}</div>
          <div class="h-52 w-full">
            <VChart :option="pieOption" autoresize />
          </div>
        </section>
      </div>

      <!-- Accounts grouped by kind -->
      <section v-for="[kind, components] in componentsByKind" :key="kind" class="card overflow-hidden">
        <div class="label border-b border-gray-100 px-4 py-2.5 dark:border-white/5">
          {{ t(`kinds.${kind}`, kind) }}
        </div>
        <ul class="divide-y divide-gray-100 dark:divide-gray-800">
          <li
            v-for="c in components"
            :key="c.account_id"
            class="flex items-baseline justify-between gap-3 px-4 py-2.5"
          >
            <span class="min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">
              {{ c.name }}
              <span v-if="c.parent_name" class="text-xs text-gray-400">· {{ c.parent_name }}</span>
            </span>
            <span class="shrink-0 text-sm tabular-nums text-gray-900 dark:text-gray-100">
              {{ formatMoney(c.amount_reporting, capital.summary?.currency ?? ui.displayCurrency, ui.localeTag) }}
            </span>
          </li>
        </ul>
      </section>

      <!-- Recent operations peek -->
      <section class="card overflow-hidden">
        <div class="border-b border-gray-100 px-4 py-2.5 dark:border-white/5">
          <span class="label">{{ t("capital.recentOps") }}</span>
        </div>
        <ul v-if="recentOps.length" class="divide-y divide-gray-100 dark:divide-gray-800">
          <li
            v-for="op in recentOps"
            :key="op.id"
            class="flex items-baseline justify-between gap-3 px-4 py-2.5"
          >
            <span class="min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">
              {{ formatSmartDate(op.op_date, ui.localeTag, smartLabels) }} ·
              {{ t(`types.${op.type}`, op.type) }}
              <span v-if="op.comment" class="text-xs text-gray-400">· {{ op.comment }}</span>
            </span>
            <span class="shrink-0 text-sm tabular-nums text-gray-900 dark:text-gray-100">
              {{ formatMoney(op.amount, op.currency, ui.localeTag) }}
            </span>
          </li>
        </ul>
      </section>
    </main>

    <Fab
      v-if="data.accounts.length > 0"
      class="fixed right-4 z-30 bottom-[calc(5rem+env(safe-area-inset-bottom))]"
      @click="sheetOpen = true"
    >
      <span class="text-lg leading-none">+</span>
    </Fab>

    <OperationSheet :opened="sheetOpen" :op="null" @close="sheetOpen = false" />
  </div>
</template>