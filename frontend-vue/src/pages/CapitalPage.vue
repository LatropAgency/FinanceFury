<script setup lang="ts">
/** Tab 1 — Capital dashboard: hero, range segments, history chart, allocation, accounts, recent ops. */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { Fab, Navbar, Segmented, SegmentedButton } from "konsta/vue";
import VChart from "vue-echarts";
import "@/charts/echarts";
import type { CapitalComponentOut } from "@core/domain/capital";
import { HISTORY_RANGE_OPTIONS } from "@core/utils/dateRange";
import { useCapitalStore } from "@/stores/capital";
import { useDataStore } from "@/stores/data";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatMoney, moneyDecimal } from "@/format/money";
import { formatDate } from "@/utils/dates";
import AsOfBar from "@/components/AsOfBar.vue";
import EmptyState from "@/components/EmptyState.vue";
import OperationSheet from "@/components/OperationSheet.vue";

const { t } = useI18n();
const router = useRouter();
const capital = useCapitalStore();
const data = useDataStore();
const ui = useUiStore();

const sheetOpen = ref(false);

// --- hero delta over the selected history window -----------------------------
const deltaPct = computed<string | null>(() => {
  const pts = capital.history;
  if (pts.length < 2) return null;
  const first = moneyDecimal(pts[0]!.total);
  const last = moneyDecimal(pts[pts.length - 1]!.total);
  if (first.isZero()) return null;
  return last.minus(first).div(first).mul(100).toFixed(1);
});

const deltaPositive = computed(() =>
  deltaPct.value !== null && moneyDecimal(deltaPct.value).gte(0),
);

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
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { fontSize: 10 },
    },
    yAxis: {
      type: "value",
      axisLabel: {
        fontSize: 10,
        formatter: (v: number) =>
          new Intl.NumberFormat(ui.localeTag, { notation: "compact", maximumFractionDigits: 1 }).format(v),
      },
      splitLine: { lineStyle: { opacity: 0.15 } },
    },
    series: [
      {
        type: "line",
        step: "end", // step-after, matching the React chart semantics
        showSymbol: false,
        data: pts.map((p) => Number(p.total)),
        lineStyle: { width: 2 },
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
    legend: { bottom: 0, type: "scroll" },
    series: [
      {
        type: "pie",
        radius: ["45%", "68%"],
        center: ["50%", "42%"],
        label: { show: false },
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

function onCustomFrom(event: Event): void {
  capital.setCustomRange((event.target as HTMLInputElement).value || null, capital.customTo);
}
function onCustomTo(event: Event): void {
  capital.setCustomRange(capital.customFrom, (event.target as HTMLInputElement).value || null);
}
</script>

<template>
  <Navbar :title="t('tabs.capital')" />
  <AsOfBar />

  <div v-if="data.accounts.length === 0" class="pt-8">
    <EmptyState />
  </div>

  <main v-else class="space-y-4 px-4 pb-28 pt-3">
    <!-- Hero: net worth + window delta -->
    <section class="rounded-2xl bg-white p-4 shadow-sm dark:bg-gray-900">
      <div class="text-xs text-gray-500 dark:text-gray-400">{{ t("capital.netWorth") }}</div>
      <div class="mt-1 text-3xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">
        {{ capital.summary ? formatMoney(capital.summary.total, capital.summary.currency, ui.localeTag) : "—" }}
      </div>
      <div
        v-if="deltaPct !== null"
        class="mt-1 text-sm tabular-nums"
        :class="deltaPositive ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'"
      >
        {{ deltaPositive ? "+" : "" }}{{ formatAmount(deltaPct, ui.localeTag) }}% ·
        {{ t(`capital.range.${capital.historyRange}`) }}
      </div>
    </section>

    <!-- Range segments -->
    <Segmented sm>
      <SegmentedButton
        v-for="opt in HISTORY_RANGE_OPTIONS"
        :key="opt.value"
        :active="capital.historyRange === opt.value"
        @click="capital.setHistoryRange(opt.value)"
      >
        {{ t(`capital.range.${opt.value}`) }}
      </SegmentedButton>
    </Segmented>
    <div v-if="capital.historyRange === 'custom'" class="flex items-center gap-2">
      <input
        type="date"
        :value="capital.customFrom ?? ''"
        @change="onCustomFrom"
        class="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      />
      <span class="text-xs text-gray-400">–</span>
      <input
        type="date"
        :value="capital.customTo ?? ''"
        @change="onCustomTo"
        class="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      />
    </div>

    <!-- Capital history chart -->
    <section
      v-if="capital.history.length > 1"
      class="rounded-2xl bg-white p-3 shadow-sm dark:bg-gray-900"
    >
      <VChart :option="chartOption" autoresize class="h-44 w-full" />
    </section>

    <!-- Allocation by kind -->
    <section
      v-if="hasPie"
      class="rounded-2xl bg-white p-3 shadow-sm dark:bg-gray-900"
    >
      <div class="px-1 pb-1 text-xs font-medium text-gray-500 dark:text-gray-400">
        {{ t("capital.allocation") }}
      </div>
      <VChart :option="pieOption" autoresize class="h-52 w-full" />
    </section>

    <!-- Accounts grouped by kind -->
    <section
      v-for="[kind, components] in componentsByKind"
      :key="kind"
      class="overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-gray-900"
    >
      <div class="border-b border-gray-100 px-4 py-2 text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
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
    <section class="overflow-hidden rounded-2xl bg-white shadow-sm dark:bg-gray-900">
      <div class="flex items-center justify-between border-b border-gray-100 px-4 py-2 dark:border-gray-800">
        <span class="text-xs font-medium text-gray-500 dark:text-gray-400">
          {{ t("capital.recentOps") }}
        </span>
        <button
          type="button"
          class="text-xs text-blue-600 dark:text-blue-400"
          @click="router.push({ name: 'operations' })"
        >
          {{ t("capital.seeAll") }}
        </button>
      </div>
      <ul v-if="recentOps.length" class="divide-y divide-gray-100 dark:divide-gray-800">
        <li
          v-for="op in recentOps"
          :key="op.id"
          class="flex items-baseline justify-between gap-3 px-4 py-2.5"
        >
          <span class="min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">
            {{ formatDate(op.op_date, ui.localeTag) }} · {{ t(`types.${op.type}`, op.type) }}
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
    class="fixed bottom-20 right-4 z-30"
    @click="sheetOpen = true"
  >
    <span class="text-lg leading-none">+</span>
  </Fab>

  <OperationSheet :opened="sheetOpen" :op="null" @close="sheetOpen = false" />
</template>