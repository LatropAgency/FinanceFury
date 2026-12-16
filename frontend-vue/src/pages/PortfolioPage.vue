<script setup lang="ts">
/** Tab 2 — Portfolio: broker chips, summary card, allocation pie, positions with detail sheet. */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { Button, Navbar, Searchbar } from "konsta/vue";
import BottomSheet from "@/components/BottomSheet.vue";
import FilterChip from "@/components/FilterChip.vue";
import VChart from "vue-echarts";
import "@/charts/echarts";
import type { PositionOut } from "@core/domain/portfolio";
import { usePortfolioStore } from "@/stores/portfolio";
import { useDataStore } from "@/stores/data";
import { usePricesStore } from "@/stores/prices";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatMoney, moneyDecimal } from "@/format/money";
import { formatDate, todayIso } from "@/utils/dates";
import AsOfBar from "@/components/AsOfBar.vue";
import EmptyState from "@/components/EmptyState.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";

const { t } = useI18n();
const router = useRouter();
const portfolio = usePortfolioStore();
const data = useDataStore();
const prices = usePricesStore();
const ui = useUiStore();

const search = ref("");
const detailPos = ref<PositionOut | null>(null);
const detailOpen = ref(false);

// --- broker chips -------------------------------------------------------------
const brokerChips = computed(() =>
  portfolio.brokers.map((b) => ({ id: b.id, name: b.name })),
);

// --- allocation pie (market value by ticker) -------------------------------------
const axisColor = computed(() => (ui.dark ? "#8b95a5" : "#6b7280"));
// iOS system palette for allocation slices (same as Capital page).
const PIE_COLORS = ["#0a84ff", "#30d158", "#bf5af2", "#ff9f0a", "#ff375f", "#5e5ce6", "#64d2ff"];

// Allocation grouping: by ticker (default), by account, or by asset type.
// Each mode is offered only when it adds information (>= 2 slices).
type AllocMode = "ticker" | "account" | "type";
const allocMode = ref<AllocMode>("ticker");

const allocTickerItems = computed(() =>
  portfolio.positions
    .filter((p) => p.market_value !== null && moneyDecimal(p.market_value).gt(0))
    .map((p) => ({ name: p.ticker, value: Number(p.market_value) }))
    .sort((a, b) => b.value - a.value),
);

const allocAccountItems = computed(() =>
  portfolio.perBroker
    .filter((b) => moneyDecimal(b.equity).gt(0))
    .map((b) => ({
      name: data.accountById.get(b.account_id)?.name ?? b.currency,
      value: Number(b.equity),
    }))
    .sort((a, b) => b.value - a.value),
);

const allocTypeItems = computed(() => {
  const groups = new Map<string, number>();
  for (const p of portfolio.positions) {
    if (p.market_value === null) continue;
    const mv = moneyDecimal(p.market_value);
    if (!mv.gt(0)) continue;
    const key = (p.type_name ?? "").trim() || t("portfolio.otherType");
    groups.set(key, (groups.get(key) ?? 0) + Number(mv));
  }
  return [...groups.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
});

// Availability is gated on the actual (scope-filtered) data, not on broker
// counts: a single-broker scope yields a 1-slice account pie, which adds nothing.
const availableModes = computed<AllocMode[]>(() => {
  const modes: AllocMode[] = [];
  if (allocTickerItems.value.length > 0) modes.push("ticker");
  if (allocAccountItems.value.length > 1) modes.push("account");
  if (allocTypeItems.value.length > 1) modes.push("type");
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

const allocationData = computed(() =>
  effectiveAllocMode.value === "account"
    ? allocAccountItems.value
    : effectiveAllocMode.value === "type"
      ? allocTypeItems.value
      : allocTickerItems.value,
);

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

// --- detail sheet: manual price override ------------------------------------------
const overridePrice = ref("");
const overrideDate = ref(todayIso());

function openDetail(pos: PositionOut): void {
  detailPos.value = pos;
  overridePrice.value = pos.price ?? "";
  overrideDate.value = ui.asOf;
  detailOpen.value = true;
}

async function saveOverride(): Promise<void> {
  const pos = detailPos.value;
  if (!pos || overridePrice.value === "" || overrideDate.value === "") return;
  const inst = data.instrumentByTicker.get(pos.ticker.toUpperCase());
  if (!inst) return;
  await prices.setManualPrice(inst.id, overrideDate.value, overridePrice.value.trim());
  detailOpen.value = false;
}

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
      <EmptyState />
    </div>

    <main v-else class="stagger-in space-y-4 px-4 pb-8 pt-3">
      <!-- Broker chips -->
      <div class="flex gap-2 overflow-x-auto px-1 py-1">
        <FilterChip
          :active="portfolio.activeBrokerId === null"
          @click="portfolio.setBroker(null)"
        >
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

      <!-- Summary card -->
      <section class="card overflow-hidden">
        <div class="flex items-start justify-between gap-2 px-4 pt-3.5">
          <div class="min-w-0">
            <div class="label">{{ t("portfolio.equity") }}</div>
            <div class="mt-0.5 text-2xl font-semibold tabular-nums tracking-tight text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.equity, summaryCurrency, ui.localeTag) }}
            </div>
          </div>
          <!-- Quote refresh (MOEX/OKX direct fetch, plan P5) -->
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
          class="px-4 pt-1.5 text-xs text-gray-500 dark:text-gray-400"
        >
          {{
            t("portfolio.refreshing", {
              done: prices.quoteProgress.done,
              total: prices.quoteProgress.total,
            })
          }}
        </p>
        <dl class="mt-3 divide-y divide-gray-100 px-4 text-sm dark:divide-gray-800">
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.cash") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.cash, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.marketValue") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.market_value, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.unrealized") }}</dt>
            <dd class="tabular-nums text-right" :class="pctClass(unrealizedPct)">
              {{ formatMoney(portfolio.totals.unrealized, summaryCurrency, ui.localeTag) }}
              <span v-if="unrealizedPct !== null">
                ({{ moneyDecimal(unrealizedPct).gt(0) ? "+" : "" }}{{ formatAmount(unrealizedPct, ui.localeTag) }}%)
              </span>
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.realized") }}</dt>
            <dd class="tabular-nums text-right" :class="pctClass(portfolio.totals.realized)">
              {{ formatMoney(portfolio.totals.realized, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div v-if="portfolio.xirr !== null" class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">XIRR</dt>
            <dd class="tabular-nums text-right" :class="pctClass(String(portfolio.xirr * 100))">
              {{ formatAmount((portfolio.xirr * 100).toFixed(1), ui.localeTag) }}%
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.dividends") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(portfolio.totals.dividends, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
        </dl>
        <div class="px-4 pb-3.5">
          <p
            v-if="portfolio.totals.missing_prices.length > 0"
            class="mt-2.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
          >
            {{ t("portfolio.missingPrices", { tickers: portfolio.totals.missing_prices.join(", ") }) }}
          </p>
          <p
            v-if="prices.quoteResult && prices.quoteResult.fetched > 0 && prices.quoteResult.errors.length === 0"
            class="mt-2.5 text-xs text-emerald-600 dark:text-emerald-400"
          >
            {{ t("portfolio.refreshDone", { count: prices.quoteResult.fetched }) }}
          </p>
          <p
            v-if="prices.quoteResult && prices.quoteResult.errors.length > 0"
            class="mt-2.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
          >
            {{ t("portfolio.refreshErrors", { errors: prices.quoteResult.errors.join("; ") }) }}
          </p>
        </div>
      </section>

      <!-- Allocation pie with grouping modes -->
      <section v-if="hasPie" class="card p-3">
        <div class="label px-1 pb-1.5">{{ t("portfolio.allocation") }}</div>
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
      </section>

      <!-- Positions -->
      <section v-if="portfolio.positions.length > 0" class="space-y-2">
        <Searchbar rounded :value="search" :placeholder="t('portfolio.searchPositions')" @input="search = ($event.target as HTMLInputElement).value" />
        <div class="card overflow-hidden">
          <ul class="divide-y divide-gray-100 dark:divide-gray-800">
            <li
              v-for="pos in filteredPositions"
              :key="pos.ticker"
              class="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-gray-50 active:bg-gray-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
              @click="openDetail(pos)"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-2">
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
                <div class="truncate text-xs text-gray-500 dark:text-gray-400">
                  {{ formatAmount(pos.quantity, ui.localeTag) }} ×
                  {{ pos.price !== null ? formatMoney(pos.price, summaryCurrency, ui.localeTag) : "—" }}
                  <span v-if="weightText(pos)"> · {{ weightText(pos) }}</span>
                </div>
              </div>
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
            v-if="filteredPositions.length === 0"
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
    </main>

    <!-- Position detail + manual price override -->
    <BottomSheet
      :opened="detailOpen"
      :title="detailPos?.ticker ?? ''"
      :subtitle="detailPos?.name ?? ''"
      @close="detailOpen = false"
    >
      <div v-if="detailPos" class="p-4">
        <!-- Single column on phones: long labels + money values overflow the
             two-across grid at narrow widths. -->
        <dl class="grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-2 sm:gap-x-4">
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.quantity") }}</dt>
              <dd class="tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatAmount(detailPos.quantity, ui.localeTag) }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.avgPrice") }}</dt>
              <dd class="tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatMoney(detailPos.average_price, summaryCurrency, ui.localeTag) }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.cost") }}</dt>
              <dd class="tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatMoney(detailPos.cost, summaryCurrency, ui.localeTag) }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.marketValue") }}</dt>
              <dd class="tabular-nums text-gray-900 dark:text-gray-100">
                {{ detailPos.market_value !== null ? formatMoney(detailPos.market_value, summaryCurrency, ui.localeTag) : "—" }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.unrealized") }}</dt>
              <dd class="tabular-nums" :class="pctClass(detailPos.unrealized)">
                {{ detailPos.unrealized !== null ? formatMoney(detailPos.unrealized, summaryCurrency, ui.localeTag) : "—" }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.realized") }}</dt>
              <dd class="tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatMoney(detailPos.realized, summaryCurrency, ui.localeTag) }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.dividends") }}</dt>
              <dd class="tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatMoney(detailPos.dividends, summaryCurrency, ui.localeTag) }}
              </dd>
            </div>
          </dl>

          <div class="mt-4 rounded-xl bg-gray-50 p-3 dark:bg-gray-800/60">
            <div class="text-xs font-medium text-gray-500 dark:text-gray-400">
              {{ t("portfolio.manualPrice") }}
            </div>
            <p v-if="detailPos.price_date" class="mt-1 text-xs text-gray-400">
              {{ t("portfolio.lastPriceDate", { date: formatDate(detailPos.price_date, ui.localeTag) }) }}
            </p>
            <!-- Stacked on phones: long override prices and native date inputs
                 overflow a two-across flex row at narrow widths. -->
            <div class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
                {{ t("portfolio.overridePrice") }}
                <input
                  v-model="overridePrice"
                  type="text"
                  inputmode="decimal"
                  class="w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
              </label>
              <label class="flex min-w-0 flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
                {{ t("portfolio.overrideDate") }}
                <input
                  v-model="overrideDate"
                  type="date"
                  class="w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
              </label>
            </div>
            <Button
              small
              filled
              rounded
              class="mt-3"
              :disabled="overridePrice === ''"
              @click="saveOverride"
            >
              {{ t("common.save") }}
            </Button>
          </div>
      </div>
    </BottomSheet>
  </div>
</template>