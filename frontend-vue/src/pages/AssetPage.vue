<script setup lang="ts">
/** Asset detail (Snowball parity, phase 3): route `/asset/:isin` — ISIN first,
 *  ticker fallback. Position stats, price with manual override (migrated from
 *  the old portfolio detail sheet), per-asset operations, received dividends
 *  and bond schedule events (calendar store, passive — schedules load on the
 *  calendar page). */
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { Button, Navbar } from "konsta/vue";
import AsOfBar from "@/components/AsOfBar.vue";
import DatePicker from "@/components/DatePicker.vue";
import OperationSheet from "@/components/OperationSheet.vue";
import type { OperationType } from "@core/db/records";
import { usePortfolioStore } from "@/stores/portfolio";
import { useDataStore } from "@/stores/data";
import { useOperationsStore } from "@/stores/operations";
import { usePricesStore } from "@/stores/prices";
import { useCalendarStore } from "@/stores/calendar";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatMoney, moneyDecimal } from "@/format/money";
import { formatDate } from "@/utils/dates";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const portfolio = usePortfolioStore();
const data = useDataStore();
const ops = useOperationsStore();
const prices = usePricesStore();
const calendar = useCalendarStore();
const ui = useUiStore();

/** Route param, decoded + uppercased (ISIN or ticker). */
const param = computed(() => decodeURIComponent(String(route.params.isin ?? "")).trim().toUpperCase());

/** ISIN match wins; otherwise the param is treated as a ticker. */
const instrument = computed(() => {
  const p = param.value;
  if (p === "") return null;
  return (
    data.instruments.find((i) => i.isin !== null && i.isin.toUpperCase() === p) ??
    data.instruments.find((i) => i.ticker.toUpperCase() === p) ??
    null
  );
});

const ticker = computed(() => instrument.value?.ticker.toUpperCase() ?? param.value);
const assetName = computed(() =>
  instrument.value?.short_name ?? instrument.value?.name ?? ticker.value,
);

/** Position row for this asset (hidden when fully sold and showSold is off). */
const position = computed(
  () => portfolio.positions.find((p) => p.ticker.toUpperCase() === ticker.value) ?? null,
);

const summaryCurrency = computed(() => portfolio.perBroker[0]?.currency ?? ui.displayCurrency);

const quote = computed(() => prices.quotesByTicker.get(ticker.value) ?? null);

/** Dividend yield vs remaining cost: "12.34" or null when cost is zero. */
const divYield = computed<string | null>(() => {
  if (position.value === null) return null;
  const cost = moneyDecimal(position.value.cost);
  if (cost.isZero()) return null;
  return moneyDecimal(position.value.dividends).div(cost).mul(100).toFixed(2);
});

function pnlClass(value: string | null): string {
  if (value === null) return "text-gray-400";
  return moneyDecimal(value).gt(0)
    ? "text-green-600 dark:text-green-400"
    : "text-red-600 dark:text-red-400";
}

function yieldText(value: string | null): string | null {
  if (value === null) return null;
  return `${formatAmount(value, ui.localeTag)}%`;
}

// --- manual price override (migrated from the old detail sheet) -----------------
const overrideDate = ref<string | null>(ui.asOf);
const overridePrice = ref("");
const overrideSaving = ref(false);

watch(() => ui.asOf, (value) => {
  overrideDate.value = value;
});

async function saveOverride(): Promise<void> {
  const inst = instrument.value;
  if (inst === null || overridePrice.value === "" || overrideDate.value === null) return;
  overrideSaving.value = true;
  try {
    await prices.setManualPrice(inst.id, overrideDate.value, overridePrice.value.trim());
    overridePrice.value = "";
  } finally {
    overrideSaving.value = false;
  }
}

const canSaveOverride = computed(
  () => instrument.value !== null && overridePrice.value !== "" && overrideDate.value !== null,
);

// --- per-asset streams -----------------------------------------------------------
/** Ledger rows for this asset (respects the operations page account filter). */
const assetRows = computed(() =>
  ops.rows.filter((r) => r.ticker !== null && r.ticker.toUpperCase() === ticker.value),
);

/** Received dividends + bond schedule events for this asset, newest first.
 *  Bond events only appear once the calendar page loaded schedules. */
const assetEvents = computed(() =>
  [...calendar.dividendEvents, ...calendar.bondEvents]
    .filter((e) => e.ticker.toUpperCase() === ticker.value)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.ticker.localeCompare(b.ticker))),
);

// --- quick-add operation ---------------------------------------------------------
const opSheetOpen = ref(false);
const opInitialType = ref<OperationType>("buy");

function quickAdd(type: OperationType): void {
  opInitialType.value = type;
  opSheetOpen.value = true;
}
</script>

<template>
  <div>
    <Navbar :title="ticker">
      <template #left>
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-full text-[#0a84ff] transition-colors active:bg-gray-100 dark:active:bg-white/10"
          :aria-label="t('common.back')"
          @click="router.back()"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="h-5 w-5" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
      </template>
    </Navbar>
    <AsOfBar />

    <!-- Unknown asset -->
    <div v-if="instrument === null && position === null" class="px-4 pt-10 text-center">
      <p class="text-sm font-medium text-gray-900 dark:text-gray-100">
        {{ t("asset.notFound") }}
      </p>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">{{ t("asset.notFoundHint") }}</p>
      <div class="mx-auto mt-3 w-fit">
        <Button small filled rounded @click="router.push('/portfolio')">
          {{ t("asset.backToPortfolio") }}
        </Button>
      </div>
    </div>

    <main v-else class="stagger-in space-y-4 px-4 pb-8 pt-3">
      <!-- Header -->
      <section class="px-1">
        <div class="flex items-center gap-2">
          <h1 class="text-lg font-semibold text-gray-900 dark:text-gray-100">{{ assetName }}</h1>
          <span
            v-if="position?.missing_price"
            class="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
          >
            {{ t("portfolio.noPrice") }}
          </span>
        </div>
        <p v-if="instrument?.sector" class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          {{ instrument.sector }}
        </p>
      </section>

      <!-- Price -->
      <section v-if="quote !== null || position !== null" class="card p-4">
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-sm tabular-nums font-semibold text-gray-900 dark:text-gray-100">
            {{ quote !== null ? formatMoney(quote.price, summaryCurrency, ui.localeTag) : "—" }}
          </span>
          <span v-if="quote !== null" class="text-xs text-gray-500 dark:text-gray-400">
            {{ t("portfolio.lastPriceDate", { date: formatDate(quote.date, ui.localeTag) }) }}
          </span>
        </div>
        <!-- Manual override -->
        <div v-if="instrument !== null" class="mt-3 space-y-2 border-t border-gray-100 pt-3 dark:border-white/5">
          <div class="label">{{ t("portfolio.manualPrice") }}</div>
          <DatePicker v-model="overrideDate" compact />
          <div class="flex items-center gap-2">
            <input
              v-model="overridePrice"
              type="text"
              inputmode="decimal"
              :placeholder="position?.price ?? t('ops.price')"
              class="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-[#0a84ff] dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
            />
            <Button
              small
              filled
              rounded
              :disabled="!canSaveOverride || overrideSaving"
              @click="saveOverride"
            >
              {{ t("common.save") }}
            </Button>
          </div>
        </div>
      </section>

      <!-- Position stats -->
      <section v-if="position !== null" class="card p-4">
        <div class="label pb-1">{{ t("asset.position") }}</div>
        <dl class="text-sm">
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.quantity") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatAmount(position.quantity, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.avgPrice") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(position.average_price, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.cost") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(position.cost, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.marketValue") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ position.market_value !== null ? formatMoney(position.market_value, summaryCurrency, ui.localeTag) : "—" }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.unrealized") }}</dt>
            <dd class="tabular-nums text-right" :class="pnlClass(position.unrealized)">
              {{ position.unrealized !== null ? formatMoney(position.unrealized, summaryCurrency, ui.localeTag) : "—" }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.realized") }}</dt>
            <dd class="tabular-nums text-right" :class="pnlClass(position.realized)">
              {{ formatMoney(position.realized, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("portfolio.dividends") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ formatMoney(position.dividends, summaryCurrency, ui.localeTag) }}
            </dd>
          </div>
          <div v-if="yieldText(divYield) !== null" class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-gray-500 dark:text-gray-400">{{ t("asset.divYield") }}</dt>
            <dd class="tabular-nums text-right text-gray-900 dark:text-gray-100">
              {{ yieldText(divYield) }}
            </dd>
          </div>
        </dl>
      </section>

      <!-- Quick-add -->
      <section class="flex gap-2 overflow-x-auto px-1 py-0.5">
        <Button small filled rounded @click="quickAdd('buy')">{{ t("portfolio.quickBuy") }}</Button>
        <Button small filled rounded @click="quickAdd('sell')">{{ t("portfolio.quickSell") }}</Button>
        <Button small filled rounded @click="quickAdd('dividend')">{{ t("portfolio.quickDividend") }}</Button>
      </section>

      <!-- Operations -->
      <section class="card overflow-hidden">
        <div class="label border-b border-gray-100 px-4 py-2.5 dark:border-white/5">
          {{ t("asset.operations") }}
        </div>
        <ul v-if="assetRows.length > 0" class="divide-y divide-gray-100 dark:divide-gray-800">
          <li
            v-for="row in assetRows"
            :key="row.op.id"
            class="flex items-center justify-between gap-3 px-4 py-2.5"
          >
            <div class="min-w-0">
              <div class="text-sm text-gray-900 dark:text-gray-100">
                {{ t(`types.${row.op.type}`, row.op.type) }}
              </div>
              <div class="truncate text-xs text-gray-500 dark:text-gray-400">
                {{ formatDate(row.op.op_date, ui.localeTag) }} · {{ row.accountName }}
                <span v-if="row.op.comment"> · {{ row.op.comment }}</span>
              </div>
            </div>
            <div class="shrink-0 text-right">
              <div v-if="row.op.quantity" class="text-xs tabular-nums text-gray-500 dark:text-gray-400">
                {{ formatAmount(row.op.quantity, ui.localeTag) }}
              </div>
              <div class="text-sm tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatMoney(row.op.amount, row.op.currency, ui.localeTag) }}
              </div>
            </div>
          </li>
        </ul>
        <p v-else class="px-4 py-3 text-center text-xs text-gray-400">
          {{ t("ops.noOperations") }}
        </p>
      </section>

      <!-- Income (dividends + bond schedule) -->
      <section v-if="assetEvents.length > 0" class="card overflow-hidden">
        <div class="label border-b border-gray-100 px-4 py-2.5 dark:border-white/5">
          {{ t("asset.income") }}
        </div>
        <ul class="divide-y divide-gray-100 dark:divide-gray-800">
          <li
            v-for="(event, i) in assetEvents"
            :key="`${event.date}-${event.kind}-${i}`"
            class="flex items-center justify-between gap-3 px-4 py-2.5"
          >
            <div class="min-w-0">
              <div class="text-sm text-gray-900 dark:text-gray-100">
                {{ t(`calendar.kind.${event.kind}`) }}
              </div>
              <div class="text-xs text-gray-500 dark:text-gray-400">
                {{ formatDate(event.date, ui.localeTag) }}
              </div>
            </div>
            <span class="shrink-0 text-sm tabular-nums text-gray-900 dark:text-gray-100">
              {{ formatMoney(event.amount, ui.displayCurrency, ui.localeTag) }}
            </span>
          </li>
        </ul>
      </section>
    </main>

    <!-- Quick-add operation sheet -->
    <OperationSheet
      :opened="opSheetOpen"
      :op="null"
      :initial-type="opInitialType"
      @close="opSheetOpen = false"
    />
  </div>
</template>