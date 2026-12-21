<script setup lang="ts">
/** Monthly report metrics table (Snowball "Отчет" parity): metrics as rows,
    periods (months/quarters/years) as horizontally scrolling columns. Mirrors
    the CSV export exactly — same filtered/grouped rows. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { ReportGroup, ReportRow } from "@core/domain/reportCsv";
import { useUiStore } from "@/stores/ui";
import { formatMoney } from "@/format/money";
import { isoToDate as toLocalDate } from "@/utils/dates";

const props = defineProps<{ rows: readonly ReportRow[]; group: ReportGroup }>();

const { t } = useI18n();
const ui = useUiStore();

/** Right-edge fade while columns remain behind the scroll edge — the clipped
    last column otherwise reads as a rendering bug (no scrollbar at rest). */
const scrollEl = ref<HTMLDivElement | null>(null);
const moreRight = ref(false);

function syncFade(): void {
  const el = scrollEl.value;
  moreRight.value = !!el && el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
}

onMounted(() => {
  syncFade();
  window.addEventListener("resize", syncFade);
});
onBeforeUnmount(() => window.removeEventListener("resize", syncFade));
// Group/period switches or data edits rebuild the table; re-check after render.
watch(() => [props.rows, props.group], () => void nextTick(syncFade));

/** `signed` rows get red/green tint; money cells round to whole units. */
const rowDefs = computed<Array<{ key: keyof ReportRow; label: string; signed: boolean }>>(() => [
  { key: "value_end", label: t("portfolio.rowValue"), signed: false },
  { key: "value_start", label: t("portfolio.rowStart"), signed: false },
  { key: "change", label: t("portfolio.rowChange"), signed: true },
  { key: "realized", label: t("portfolio.rowRealized"), signed: true },
  { key: "dividends", label: t("portfolio.rowDividends"), signed: false },
  { key: "taxes", label: t("portfolio.rowTaxes"), signed: false },
  { key: "fees", label: t("portfolio.rowFees"), signed: false },
  { key: "buys", label: t("portfolio.rowBuys"), signed: false },
  { key: "sells", label: t("portfolio.rowSells"), signed: false },
  { key: "trades", label: t("portfolio.rowTrades"), signed: false },
  { key: "deposits", label: t("portfolio.rowDeposits"), signed: false },
  { key: "withdrawals", label: t("portfolio.rowWithdrawals"), signed: false },
]);

function cellText(row: ReportRow, key: keyof ReportRow): string {
  const value = row[key];
  return key === "trades" ? String(value) : formatMoney(String(value), ui.displayCurrency, ui.localeTag, 0);
}

/** Red for negative, green for positive on signed rows; zero stays neutral. */
function cellClass(row: ReportRow, def: { key: keyof ReportRow; signed: boolean }): string {
  // Privacy mode masks amounts — never leak the sign via tint either.
  if (ui.hideAmounts) return "";
  if (!def.signed) return "";
  const v = String(row[def.key]);
  if (v.startsWith("-")) return "text-red-600 dark:text-red-400";
  return v === "0" ? "" : "text-emerald-600 dark:text-emerald-400";
}

/** Column header label per grouping (months localized, quarters/years compact). */
function columnLabel(period: string): string {
  if (props.group === "year") return period;
  if (props.group === "quarter") return period.replace("-Q", " Q");
  const d = toLocalDate(`${period}-01`);
  const mm = new Intl.DateTimeFormat(ui.localeTag, { month: "short" }).format(d);
  // Year suffix on January keeps the axis unambiguous across year boundaries.
  return d.getMonth() === 0 ? `${mm} ${String(d.getFullYear()).slice(2)}` : mm;
}
</script>

<template>
  <div class="card p-3">
    <div class="relative">
      <div ref="scrollEl" class="overflow-x-auto" @scroll.passive="syncFade">
        <table class="w-full text-xs">
          <thead>
            <tr>
              <th class="sticky-col label px-2 py-1.5 text-left"></th>
              <th
                v-for="row in props.rows"
                :key="row.period"
                class="whitespace-nowrap px-2 py-1.5 text-right font-semibold text-gray-500 dark:text-gray-400"
              >
                {{ columnLabel(row.period) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="def in rowDefs"
              :key="def.key"
              class="border-t border-gray-100 dark:border-white/5"
            >
              <th
                class="sticky-col whitespace-nowrap px-2 py-1.5 text-left font-medium text-gray-700 dark:text-gray-300"
              >
                {{ def.label }}
              </th>
              <td
                v-for="row in props.rows"
                :key="row.period"
                class="whitespace-nowrap px-2 py-1.5 text-right tabular-nums"
                :class="cellClass(row, def)"
              >
                {{ cellText(row, def.key) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <!-- Scroll affordance: fades the clipped right edge while more columns
           remain; matches the card bg so scrolled cells don't bleed through. -->
      <div
        v-show="moreRight"
        class="table-fade pointer-events-none absolute inset-y-0 right-0 w-10"
        aria-hidden="true"
      ></div>
    </div>
  </div>
</template>