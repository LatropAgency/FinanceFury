<script setup lang="ts">
/** Dividend & coupon calendar: received dividends from operations + upcoming
    bond coupons/amortizations/redemptions from MOEX ISS schedules. */
import { computed, onMounted, watch } from "vue";
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import { Navbar } from "konsta/vue";
import AsOfBar from "@/components/AsOfBar.vue";
import EmptyState from "@/components/EmptyState.vue";
import FilterChip from "@/components/FilterChip.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";
import type { TaxMode } from "@/stores/calendar";
import { useCalendarStore } from "@/stores/calendar";
import { useDataStore } from "@/stores/data";
import { useUiStore } from "@/stores/ui";
import { formatMoney } from "@/format/money";
import { formatMonthDay, isoToDate as toLocalDate } from "@/utils/dates";

const { t } = useI18n();
const cal = useCalendarStore();
const data = useDataStore();
const ui = useUiStore();

const { taxMode, yearFilter } = storeToRefs(cal);

const taxOptions = computed<Array<{ value: TaxMode; label: string }>>(() => [
  { value: "net", label: t("calendar.afterTax") },
  { value: "gross", label: t("calendar.beforeTax") },
]);

const kindLabels = computed<Record<string, string>>(() => ({
  dividend: t("calendar.kind.dividend"),
  coupon: t("calendar.kind.coupon"),
  amortization: t("calendar.kind.amortization"),
  redemption: t("calendar.kind.redemption"),
}));

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat(ui.localeTag, { month: "long", year: "numeric" }).format(
    toLocalDate(`${month}-01`),
  );
}

function money(value: string): string {
  return formatMoney(value, ui.displayCurrency, ui.localeTag);
}

onMounted(() => void cal.ensureSchedules());
// Imported positions (new tickers) need schedules too; joined keys avoid
// passing a store getter into watch directly.
watch(() => cal.heldTickers.join(","), () => void cal.ensureSchedules());
</script>

<template>
  <div>
    <Navbar :title="t('tabs.calendar')" />
    <AsOfBar />

    <div v-if="data.accounts.length === 0" class="pt-8">
      <EmptyState />
    </div>

    <main v-else class="stagger-in space-y-4 px-4 pb-8 pt-3">
      <!-- Received vs planned totals -->
      <div class="grid grid-cols-2 gap-3">
        <div class="card px-4 py-3">
          <div class="label">{{ t("calendar.received") }}</div>
          <div class="mt-1 text-lg font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            {{ money(cal.totals.received) }}
          </div>
        </div>
        <div class="card px-4 py-3">
          <div class="label">{{ t("calendar.planned") }}</div>
          <div class="mt-1 text-lg font-semibold tabular-nums text-blue-600 dark:text-blue-400">
            {{ money(cal.totals.planned) }}
          </div>
        </div>
      </div>

      <!-- After-tax / pre-tax toggle (dividend events only) -->
      <SegmentedControl v-model="taxMode" :options="taxOptions" />

      <!-- Year chips -->
      <div v-if="cal.years.length > 1" class="flex gap-2 overflow-x-auto px-1 py-1">
        <FilterChip :active="yearFilter === null" @click="cal.setYearFilter(null)">
          {{ t("calendar.allYears") }}
        </FilterChip>
        <FilterChip
          v-for="y in cal.years"
          :key="y"
          :active="yearFilter === y"
          @click="cal.setYearFilter(y)"
        >
          {{ y }}
        </FilterChip>
      </div>

      <p v-if="cal.status === 'loading'" class="py-2 text-center text-xs text-gray-400">
        {{ t("calendar.loading") }}
      </p>
      <p
        v-else-if="cal.error"
        class="py-2 text-center text-xs text-amber-600 dark:text-amber-400"
      >
        {{ cal.error }}
      </p>

      <!-- Month-grouped events -->
      <div v-if="cal.months.length > 0" class="cal-months-grid">
        <section v-for="m in cal.months" :key="m.month" class="card overflow-hidden">
          <div
            class="label flex items-center justify-between border-b border-gray-100 px-4 py-2.5 dark:border-white/5"
          >
            <span>{{ monthLabel(m.month) }}</span>
            <span class="tabular-nums text-gray-500 dark:text-gray-400">{{ money(m.total) }}</span>
          </div>
          <ul class="divide-y divide-gray-100 dark:divide-gray-800">
            <li
              v-for="(ev, i) in m.events"
              :key="`${ev.ticker}-${ev.kind}-${ev.date}-${i}`"
              class="flex items-center justify-between gap-3 px-4 py-2.5"
            >
              <div class="min-w-0">
                <div class="text-sm text-gray-900 dark:text-gray-100">
                  <span class="font-medium">{{ ev.ticker }}</span>
                  <span class="ml-1.5 text-xs text-gray-500 dark:text-gray-400">
                    {{ kindLabels[ev.kind] }}
                  </span>
                </div>
                <div class="truncate text-xs text-gray-500 dark:text-gray-400">
                  {{ formatMonthDay(ev.date, ui.localeTag) }} · {{ ev.name }}
                </div>
              </div>
              <span
                class="shrink-0 text-sm tabular-nums"
                :class="
                  ev.status === 'planned'
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-gray-900 dark:text-gray-100'
                "
              >
                {{ money(ev.amount) }}
              </span>
            </li>
          </ul>
        </section>
      </div>
      <p v-else class="py-6 text-center text-sm text-gray-400">{{ t("calendar.empty") }}</p>
    </main>
  </div>
</template>