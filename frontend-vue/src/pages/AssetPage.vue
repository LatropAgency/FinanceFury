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
import TickerAvatar from "@/components/TickerAvatar.vue";
import type { OperationType } from "@core/db/records";
import { usePortfolioStore } from "@/stores/portfolio";
import { useDataStore } from "@/stores/data";
import { useOperationsStore } from "@/stores/operations";
import { usePricesStore } from "@/stores/prices";
import { useCalendarStore } from "@/stores/calendar";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatMoney, moneyDecimal } from "@/format/money";
import { errMessage } from "@/quotes/moex";
import { formatDate } from "@/utils/dates";
import { quoteDisplayPrice } from "@/utils/quoteDisplay";
import { isValidDecimal } from "@/utils/decimal";
import { inputClass } from "@/utils/inputStyles";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const portfolio = usePortfolioStore();
const data = useDataStore();
const ops = useOperationsStore();
const prices = usePricesStore();
const calendar = useCalendarStore();
const ui = useUiStore();

/** Deep-link safety: a freshly opened tab on this route has nothing to go back to. */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.push("/portfolio");
}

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

// Background-fill MOEX metadata (name/ISIN/type) when the record is stale —
// makes /asset/:isin deep links work and gives lists real names.
watch(
  instrument,
  (inst) => {
    if (inst !== null) void data.enrichInstrument(inst);
  },
  { immediate: true },
);

/** Position row for this asset (hidden when fully sold and showSold is off). */
const position = computed(
  () => portfolio.positions.find((p) => p.ticker.toUpperCase() === ticker.value) ?? null,
);

const summaryCurrency = computed(() => portfolio.perBroker[0]?.currency ?? ui.displayCurrency);

const quote = computed(() => prices.quotesByTicker.get(ticker.value) ?? null);

/**
 * Quote price in the display currency — raw price rows carry no currency
 * (MOEX=RUB, OKX=USDT), so the quote line must convert like every builder
 * does; showing the raw value mislabels foreign-currency quotes.
 */
const quotePriceDisplay = computed<string | null>(() => {
  const q = quote.value;
  if (q === null) return null;
  // ui.asOf, not q.date: the portfolio builder converts at asOf, so this line
  // and the portfolio row must share the rate date.
  return quoteDisplayPrice(q.price, q.source, ui.asOf, data.fxRates, ui.displayCurrency);
});

/**
 * Manual price form shown only when no *usable* automatic quote exists —
 * MOEX/OKX-covered tickers must fetch prices on their own, so manual entry
 * stays an escape hatch for instruments no source quotes (delisted,
 * off-board, suspended, …). A stale auto quote (no fresh row for over a
 * week) counts as "no usable quote" so those instruments get the form back.
 */
const QUOTE_STALE_MS = 7 * 24 * 3_600_000;
const needsManualPrice = computed(() => {
  if (instrument.value === null) return false;
  const q = quote.value;
  if (q === null || q.source === "manual") return true;
  const age = Date.now() - Date.parse(q.date);
  return Number.isFinite(age) && age > QUOTE_STALE_MS;
});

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
const overrideError = ref<string | null>(null);

watch(() => ui.asOf, (value) => {
  overrideDate.value = value;
});

async function saveOverride(): Promise<void> {
  const inst = instrument.value;
  if (inst === null || overridePrice.value === "" || overrideDate.value === null) return;
  overrideSaving.value = true;
  overrideError.value = null;
  try {
    await prices.setManualPrice(inst.id, overrideDate.value, overridePrice.value.trim());
    overridePrice.value = "";
  } catch (err) {
    overrideError.value = errMessage(err);
  } finally {
    overrideSaving.value = false;
  }
}

const canSaveOverride = computed(
  () =>
    instrument.value !== null &&
    overrideDate.value !== null &&
    isValidDecimal(overridePrice.value),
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

// --- sector / country tags (phase 5) -------------------------------------------
/** Sector label: record sector → ISS-resolved code (translated) → null. */
const sectorText = computed<string | null>(() => {
  const raw = instrument.value?.sector;
  if (raw !== null && raw !== undefined && raw.trim() !== "") return raw.trim();
  const code = portfolio.sectorByTicker.get(ticker.value);
  if (code === null || code === undefined) return null;
  return t(`sectors.${code}`);
});

// Resolve this asset's sector even when the portfolio page hasn't loaded it
// (deep link / sold-out asset); the store caches and dedupes. Immediate so a
// fresh mount / refresh at /asset/:ticker triggers the fetch.
watch(ticker, () => {
  void portfolio.ensureSectors([ticker.value]);
}, { immediate: true });

const editingCountry = ref(false);
const countryDraft = ref("");
const countrySaving = ref(false);
const countrySaveError = ref<string | null>(null);

// vue-router reuses this component for /asset/:isin — reset the editor when
// the param changes so a stale draft can't be saved onto the next asset.
watch(ticker, () => {
  editingCountry.value = false;
  countryDraft.value = "";
  countrySaveError.value = null;
});

function startCountryEdit(): void {
  countryDraft.value = instrument.value?.country ?? "";
  countrySaveError.value = null;
  editingCountry.value = true;
}

async function saveCountry(): Promise<void> {
  const inst = instrument.value;
  if (inst === null) return;
  countrySaving.value = true;
  countrySaveError.value = null;
  try {
    const trimmed = countryDraft.value.trim();
    await data.updateInstrument(inst.id, { country: trimmed === "" ? null : trimmed });
    editingCountry.value = false;
  } catch (err) {
    countrySaveError.value = errMessage(err);
  } finally {
    countrySaving.value = false;
  }
}
</script>

<template>
  <div>
    <Navbar :title="ticker">
      <template #left>
        <button
          type="button"
          class="flex h-11 w-11 items-center justify-center rounded-full text-[#0a84ff] transition-colors active:bg-gray-100 dark:active:bg-white/10"
          :aria-label="t('common.back')"
          @click="goBack()"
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
          <TickerAvatar :ticker="ticker" />
          <h1 class="text-lg font-semibold text-gray-900 dark:text-gray-100">{{ assetName }}</h1>
          <span
            v-if="position?.missing_price"
            class="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
          >
            {{ t("portfolio.noPrice") }}
          </span>
        </div>
        <p v-if="sectorText !== null || (instrument?.country ?? '') !== '' || instrument !== null" class="mt-1 flex flex-wrap items-center gap-1.5">
          <span
            v-if="sectorText !== null"
            class="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600 dark:bg-white/10 dark:text-gray-300"
          >
            {{ sectorText }}
          </span>
          <span
            v-if="(instrument?.country ?? '') !== ''"
            class="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600 dark:bg-white/10 dark:text-gray-300"
          >
            {{ instrument?.country }}
          </span>
          <button
            v-if="instrument !== null && !editingCountry"
            type="button"
            class="text-[11px] font-medium text-[#0a84ff]"
            @click="startCountryEdit"
          >
            {{ (instrument?.country ?? '') !== "" ? t("asset.country") : t("asset.addCountry") }}
          </button>
        </p>
        <div v-if="editingCountry && instrument !== null" class="mt-2 flex items-center gap-2">
          <input
            v-model="countryDraft"
            type="text"
            :placeholder="t('asset.countryPlaceholder')"
            :class="`flex-1 ${inputClass}`"
          />
          <Button small inline filled rounded :disabled="countrySaving" @click="saveCountry">
            {{ t("common.save") }}
          </Button>
        </div>
        <p v-if="countrySaveError !== null" class="mt-1 text-xs text-red-600 dark:text-red-400">
          {{ t("ops.saveFailed", { message: countrySaveError }) }}
        </p>
      </section>

      <div v-if="quote !== null || position !== null" class="chart-row">
      <!-- Price -->
      <section v-if="quote !== null || position !== null" class="card p-4">
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-sm tabular-nums font-semibold text-gray-900 dark:text-gray-100">
            {{ quotePriceDisplay !== null ? formatMoney(quotePriceDisplay, ui.displayCurrency, ui.localeTag) : "—" }}
          </span>
          <span v-if="quote !== null" class="text-xs text-gray-500 dark:text-gray-400">
            {{ t("portfolio.lastPriceDate", { date: formatDate(quote.date, ui.localeTag) }) }}
          </span>
        </div>
        <!-- Manual override — only when no automatic quote exists -->
        <div v-if="needsManualPrice" class="mt-3 space-y-2 border-t border-gray-100 pt-3 dark:border-white/5">
          <div class="label">{{ t("portfolio.manualPrice") }}</div>
          <DatePicker v-model="overrideDate" compact />
          <div class="flex items-center gap-2">
            <input
              v-model="overridePrice"
              type="text"
              inputmode="decimal"
              :placeholder="position?.price ?? t('ops.price')"
              :class="`flex-1 ${inputClass}`"
            />
            <Button
              small
              inline
              filled
              rounded
              :disabled="!canSaveOverride || overrideSaving"
              @click="saveOverride"
            >
              {{ t("common.save") }}
            </Button>
          </div>
          <p v-if="overrideError !== null" class="text-xs text-red-600 dark:text-red-400">
            {{ t("ops.saveFailed", { message: overrideError }) }}
          </p>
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
      </div>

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