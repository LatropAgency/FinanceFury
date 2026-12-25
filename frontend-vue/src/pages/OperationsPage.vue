<script setup lang="ts">
/** Tab 3 — Operations: Ledger / Income / Realized segments + Finam CSV import. */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { Button, Fab, Navbar, Searchbar } from "konsta/vue";
import FilterChip from "@/components/FilterChip.vue";
import type { FinamParseResult } from "@core/domain/finam";
import type { ImportBatchRecord, OperationRecord, OperationType } from "@core/db/records";
import { parseFinamCsv } from "@core/domain/finam";
import { OPERATION_TYPES, useOperationsStore } from "@/stores/operations";
import { usePortfolioStore } from "@/stores/portfolio";
import { useDataStore } from "@/stores/data";
import { useUiStore } from "@/stores/ui";
import { formatAmount, formatMoney } from "@/format/money";
import { formatSmartDate, isoToDate as toLocalDate } from "@/utils/dates";
import { batchLinkedCounts, scopeBatches } from "@/utils/import-batches";
import { summarizeOperations } from "@/utils/operation-stats";
import { newId, nowIso } from "@/utils/time";
import { mergeQuery, qStr } from "@/utils/view-query";
import AsOfBar from "@/components/AsOfBar.vue";
import EmptyState from "@/components/EmptyState.vue";
import BottomSheet from "@/components/BottomSheet.vue";
import OperationSheet from "@/components/OperationSheet.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";
import ActiveFilterChip from "@/components/ActiveFilterChip.vue";

const { t } = useI18n();
const ops = useOperationsStore();
const portfolio = usePortfolioStore();
const data = useDataStore();
const ui = useUiStore();

const smartLabels = computed(() => ({ today: t("view.today"), yesterday: t("picker.yesterday") }));

type Segment = "ledger" | "income" | "realized";
const segment = ref<Segment>("ledger");

const segmentOptions = computed<Array<{ value: Segment; label: string }>>(() => [
  { value: "ledger", label: t("ops.ledger") },
  { value: "income", label: t("ops.income") },
  { value: "realized", label: t("ops.realized") },
]);

const search = ref("");
const editOp = ref<OperationRecord | null>(null);
const editOpen = ref(false);
const newOpen = ref(false);

function openEdit(op: OperationRecord): void {
  editOp.value = op;
  editOpen.value = true;
}

const currencyOf = computed(() => portfolio.perBroker[0]?.currency ?? ui.displayCurrency);

// --- import history -------------------------------------------------------------
const historyOpen = ref(false);
/** Ledger narrowed to the operations one import added (legacy "Show rows"). */
const batchFilterId = ref<string | null>(null);
const revertingBatchId = ref<string | null>(null);
const revertError = ref<string | null>(null);
const revertDoneMsg = ref<string | null>(null);

/** Operations still linked per batch — the "connected rows" count. */
const linkedCounts = computed(() => batchLinkedCounts(data.operations));
/** History list: account-chip scope, newest first. */
const historyBatches = computed(() => scopeBatches(data.importBatches, ops.effectiveAccountFilter));
/** Banner label — looked up unscoped so it survives an account-chip switch. */
const activeBatchFilename = computed(() =>
  batchFilterId.value
    ? (data.importBatches.find((b) => b.id === batchFilterId.value)?.filename ?? null)
    : null,
);

// Deleting an account cascades its batches — drop a stale filter instead of
// leaving an unexplained empty ledger.
watch(
  () => data.importBatches,
  (batches) => {
    if (batchFilterId.value && !batches.some((b) => b.id === batchFilterId.value)) {
      batchFilterId.value = null;
    }
  },
);

function openHistory(): void {
  revertError.value = null;
  revertDoneMsg.value = null;
  historyOpen.value = true;
}

function batchDate(iso: string): string {
  return new Intl.DateTimeFormat(ui.localeTag, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso),
  );
}

/** Toggle the batch filter; scope the account chip to the batch's account so
 *  its rows are actually visible under the chips (else the ledger goes empty). */
function toggleBatchFilter(batch: ImportBatchRecord): void {
  revertError.value = null;
  if (batchFilterId.value === batch.id) {
    batchFilterId.value = null;
    return;
  }
  batchFilterId.value = batch.id;
  if (ops.effectiveAccountFilter !== batch.account_id) ops.setAccount(batch.account_id);
  historyOpen.value = false;
  window.scrollTo({ top: 0 });
}

async function revertBatch(batch: ImportBatchRecord): Promise<void> {
  const linked = linkedCounts.value.get(batch.id) ?? 0;
  if (batch.reverted_at || linked === 0 || revertingBatchId.value !== null) return;
  if (!window.confirm(t("ops.revertConfirm", { count: linked, filename: batch.filename }))) return;
  revertingBatchId.value = batch.id;
  revertError.value = null;
  revertDoneMsg.value = null;
  try {
    await data.revertImport(batch.id);
    if (batchFilterId.value === batch.id) batchFilterId.value = null;
    revertDoneMsg.value = t("ops.revertDone", { count: linked });
  } catch (err) {
    revertError.value = err instanceof Error ? err.message : String(err);
  } finally {
    revertingBatchId.value = null;
  }
}

// --- ledger filter sheet -------------------------------------------------------
// Account/type/year chips live in one sheet instead of three rows above the
// ledger; active filters show as removable chips inline.
const filtersOpen = ref(false);
const activeFilterCount = computed(
  () =>
    (ops.effectiveAccountFilter !== null ? 1 : 0) +
    (ops.typeFilter !== null ? 1 : 0) +
    (ops.effectiveYearFilter !== null ? 1 : 0),
);
const activeAccountName = computed(() =>
  ops.effectiveAccountFilter ? (data.accountById.get(ops.effectiveAccountFilter)?.name ?? "") : "",
);
function resetFilters(): void {
  ops.setAccount(null);
  ops.setType(null);
  ops.setYear(null);
}

// --- URL sync: view state lives in the query (bookmarkable views) -------------
const route = useRoute();
const router = useRouter();

const qSeg = qStr(route.query, "segment");
if (qSeg === "income" || qSeg === "realized") segment.value = qSeg;
const qAccount = qStr(route.query, "account");
if (qAccount !== null && data.accountById.has(qAccount)) ops.setAccount(qAccount);
const qType = qStr(route.query, "type");
if (qType !== null && (OPERATION_TYPES as string[]).includes(qType)) ops.setType(qType as OperationType);
const qYear = qStr(route.query, "year");
if (qYear !== null && /^\d{4}$/.test(qYear)) ops.setYear(Number(qYear));

watch(
  [segment, () => ops.effectiveAccountFilter, () => ops.typeFilter, () => ops.effectiveYearFilter],
  ([seg, acc, typ, yr]) => {
    router.replace({
      path: route.path,
      query: mergeQuery(route.query, {
        segment: seg === "ledger" ? null : seg,
        account: acc,
        type: typ,
        year: yr === null ? null : String(yr),
      }),
    });
  },
);

// --- ledger --------------------------------------------------------------------
const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase();
  // Batch filter first: only the operations one import added (legacy parity —
  // composes with search/type/year so they can be narrowed further).
  const rows = batchFilterId.value
    ? ops.rows.filter((r) => r.op.import_batch_id === batchFilterId.value)
    : ops.rows;
  if (!q) return rows;
  return rows.filter((r) =>
    (r.ticker ?? "").toLowerCase().includes(q) ||
    (r.instrumentName ?? "").toLowerCase().includes(q) ||
    r.accountName.toLowerCase().includes(q) ||
    (r.op.comment ?? "").toLowerCase().includes(q),
  );
});

/** Ledger summary for exactly the filtered rows (legacy summary bar parity). */
const stats = computed(() =>
  summarizeOperations(filteredRows.value.map((r) => r.op), data.fxRates, ui.displayCurrency),
);

const PAGE_SIZE = 60;
const visibleCount = ref(PAGE_SIZE);

// --- multiselect batch delete (ledger) -----------------------------------------
const selectMode = ref(false);
const selectedIds = ref<Set<string>>(new Set());
const deleting = ref(false);
const deleteError = ref<string | null>(null);

const selectedCount = computed(() => selectedIds.value.size);

/** Row tap: toggle selection in select mode, otherwise open the editor. */
function rowClicked(op: OperationRecord): void {
  if (deleting.value) return; // selection is frozen while a delete is in flight
  if (!selectMode.value) {
    openEdit(op);
    return;
  }
  const next = new Set(selectedIds.value);
  if (next.has(op.id)) next.delete(op.id);
  else next.add(op.id);
  selectedIds.value = next;
}

function enterSelectMode(): void {
  selectMode.value = true;
  deleteError.value = null;
}

function exitSelectMode(): void {
  selectMode.value = false;
  selectedIds.value = new Set();
  deleteError.value = null;
}

/** Select every row matching the current search/filters (not just the rendered pages). */
function selectAllVisible(): void {
  if (deleting.value) return;
  selectedIds.value = new Set(filteredRows.value.map((r) => r.op.id));
}

async function deleteSelected(): Promise<void> {
  const ids = [...selectedIds.value];
  if (ids.length === 0 || deleting.value) return;
  if (!window.confirm(t("ops.deleteSelectedConfirm", { count: ids.length }))) return;
  deleting.value = true;
  deleteError.value = null;
  try {
    await data.deleteOperations(ids);
    exitSelectMode();
  } catch (err) {
    // Surface Dexie failures (quota, transaction abort) instead of an
    // unhandled rejection — selection stays intact so the user can retry.
    deleteError.value = err instanceof Error ? err.message : String(err);
  } finally {
    deleting.value = false;
  }
}

// `ops.effectiveAccountFilter` must be a getter — store props are unwrapped
// values, and passing the raw value to watch() warns "Invalid watch source".
watch([search, () => ops.effectiveAccountFilter, () => ops.typeFilter, () => ops.yearFilter, batchFilterId], () => {
  visibleCount.value = PAGE_SIZE;
  // Selection is scoped to the current filter — a filter change clears it so
  // «Удалить» can never hit rows the user cannot see.
  selectedIds.value = new Set();
});

// Selection mode is a ledger-only affordance.
watch(segment, (s) => {
  if (s !== "ledger" && selectMode.value) exitSelectMode();
});

const visibleRows = computed(() => filteredRows.value.slice(0, visibleCount.value));

const monthGroups = computed<Array<{ month: string; rows: typeof visibleRows.value }>>(() => {
  const map = new Map<string, typeof visibleRows.value>();
  for (const row of visibleRows.value) {
    const month = row.op.op_date.slice(0, 7);
    const list = map.get(month);
    if (list) list.push(row);
    else map.set(month, [row]);
  }
  return [...map.entries()].map(([month, rows]) => ({ month, rows }));
});

const hasMore = computed(() => visibleCount.value < filteredRows.value.length);

// Infinite scroll via sentinel.
const sentinel = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;
onMounted(() => {
  if (!sentinel.value) return;
  observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && hasMore.value) {
      visibleCount.value += PAGE_SIZE;
    }
  });
  observer.observe(sentinel.value);
});
// The sentinel lives inside v-if="segment === 'ledger'" — switching segments
// unmounts it and switching back mounts a fresh node the observer never saw,
// so re-attach on every remount or infinite scroll silently dies.
watch(sentinel, (el) => {
  observer?.disconnect();
  if (el) observer?.observe(el);
});
onBeforeUnmount(() => observer?.disconnect());

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat(ui.localeTag, { month: "long", year: "numeric" }).format(
    toLocalDate(`${month}-01`),
  );
}

// --- Finam CSV import -------------------------------------------------------------
const importSheetOpen = ref(false);
const importAccountId = ref<string | null>(null);
const importResult = ref<FinamParseResult | null>(null);
const importError = ref<string | null>(null);
const importing = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
/** Account row currently highlighted as a drag-and-drop target. */
const dropAccountId = ref<string | null>(null);

function openImporter(): void {
  importResult.value = null;
  importError.value = null;
  importAccountId.value = null;
  importSheetOpen.value = true;
}

function pickFile(): void {
  fileInput.value?.click();
}

/** Shared import pipeline — used by the file picker and drag-and-drop. */
async function importFile(file: File, accountId: string): Promise<void> {
  // Re-entry guard: a second file picked/dropped mid-import would snapshot the
  // same existingHashes before either batch lands, defeating dedupe and
  // inserting duplicates that cannot be reverted from the UI.
  if (importing.value) return;
  importing.value = true;
  importError.value = null;
  try {
    const text = await file.text();
    const existingHashes = data.operations
      .filter((o) => o.account_id === accountId && o.source === "finam_csv" && o.source_hash !== null)
      .map((o) => o.source_hash as string);
    const result = await parseFinamCsv(text, { existingHashes });
    const now = nowIso();
    const batchId = newId();
    const maxSeq = data.operations.reduce((max, o) => Math.max(max, o.seq), 0);
    const recs: OperationRecord[] = [];
    for (let i = 0; i < result.rows.length; i++) {
      const row = result.rows[i]!;
      const inst = row.ticker ? await data.ensureInstrument(row.ticker, row.currency) : null;
      recs.push({
        id: newId(),
        account_id: accountId,
        op_date: row.op_date,
        op_time: row.op_time,
        seq: maxSeq + 1 + i,
        type: row.type,
        instrument_id: inst?.id ?? null,
        quantity: row.quantity,
        price: row.price,
        amount: row.amount,
        currency: row.currency,
        dividend_gross: row.dividend_gross,
        tax: row.tax,
        comment: row.comment,
        source: "finam_csv",
        source_hash: row.source_hash,
        import_batch_id: batchId,
        created_at: now,
        local_updated_at: now,
      });
    }
    await data.upsertOperations(recs);
    await data.upsertImportBatch({
      id: batchId,
      account_id: accountId,
      filename: file.name,
      created_at: now,
      rows_total: result.rows_total,
      rows_inserted: result.rows_inserted,
      rows_skipped: result.rows_skipped,
      rows_failed: result.rows_failed,
      errors: result.errors.map((e) => `row ${e.row}: ${e.error}`),
      reverted_at: null,
      local_updated_at: now,
    });
    importSheetOpen.value = false;
    importResult.value = result;
  } catch (err) {
    importError.value = err instanceof Error ? err.message : String(err);
  } finally {
    importing.value = false;
  }
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const accountId = importAccountId.value;
  input.value = "";
  if (!file || !accountId) return;
  await importFile(file, accountId);
}

/** Drop a CSV onto an account row → import straight into that account. */
async function onDropFile(accountId: string, event: DragEvent): Promise<void> {
  dropAccountId.value = null;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  const isCsv = file.type === "text/csv" || file.name.toLowerCase().endsWith(".csv");
  if (!isCsv) {
    importError.value = t("ops.importBadFile");
    return;
  }
  await importFile(file, accountId);
}

function incomeLabel(key: string): string {
  if (key === "_fees") return t("ops.feesTotal");
  const month = key.match(/^(\d{4}-\d{2})/);
  if (month) return monthLabel(month[1]!);
  return key;
}
</script>

<template>
  <div>
    <Navbar :title="t('tabs.operations')" />
    <AsOfBar />

    <div v-if="data.accounts.length === 0" class="pt-8">
      <EmptyState />
    </div>

    <main
      v-else
      class="space-y-4 px-4 pt-3"
      :class="selectMode && segment === 'ledger' ? 'pb-24' : 'pb-8'"
    >
      <!-- Ledger / Income / Realized segments -->
      <SegmentedControl v-model="segment" :options="segmentOptions" />

      <!-- ---------------- LEDGER ---------------- -->
      <template v-if="segment === 'ledger'">
        <!-- Filter trigger + removable chips for active filters; actions right. -->
        <div class="flex flex-wrap items-center gap-2">
          <FilterChip :active="activeFilterCount > 0" @click="filtersOpen = true">
            {{
              activeFilterCount > 0
                ? t("filters.active", { count: activeFilterCount })
                : t("filters.title")
            }}
          </FilterChip>
          <ActiveFilterChip
            v-if="ops.effectiveAccountFilter"
            :name="activeAccountName"
            @remove="ops.setAccount(null)"
          />
          <ActiveFilterChip
            v-if="ops.typeFilter"
            :name="t(`types.${ops.typeFilter}`)"
            @remove="ops.setType(null)"
          />
          <ActiveFilterChip
            v-if="ops.effectiveYearFilter"
            :name="String(ops.effectiveYearFilter)"
            @remove="ops.setYear(null)"
          />
          <div class="ml-auto flex shrink-0 gap-2 sm:ml-0">
            <!-- v-if/v-else instead of :filled="!selectMode": a false `filled`
                 prop still lands in the DOM as filled="false", which the
                 gradient CSS matches -> invisible blue-on-blue label.
                 `inline` keeps buttons content-width instead of konsta's w-full. -->
            <Button
              v-if="!selectMode"
              small
              inline
              filled
              rounded
              aria-pressed="false"
              @click="enterSelectMode()"
            >
              {{ t("ops.selectOperations") }}
            </Button>
            <Button
              v-else
              small
              inline
              outline
              rounded
              aria-pressed="true"
              @click="exitSelectMode()"
            >
              {{ t("ops.cancelSelection") }}
            </Button>
            <Button small inline outline rounded @click="openHistory">
              {{ t("ops.importHistory") }}
            </Button>
            <Button small inline filled rounded @click="openImporter">
              {{ t("ops.importFinam") }}
            </Button>
          </div>
        </div>

        <Searchbar
          rounded
          :value="search"
          :placeholder="t('ops.searchOperations')"
          @input="search = ($event.target as HTMLInputElement).value"
          @clear="search = ''"
        />

        <!-- Live summary: count + net cashflow of the filtered rows. -->
        <p
          v-if="filteredRows.length > 0"
          class="flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-gray-500 dark:text-gray-400"
        >
          <span>{{ t("ops.statsCount", { count: filteredRows.length }) }}</span>
          <span aria-hidden="true">·</span>
          <span>
            {{ t("ops.statsNet") }}:
            <span
              class="font-semibold"
              :class="stats.negative ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'"
            >{{ stats.negative || ui.hideAmounts ? "" : "+" }}{{ formatMoney(stats.net, ui.displayCurrency, ui.localeTag) }}</span>
          </span>
        </p>

        <!-- Active import filter: the ledger shows only this batch's rows. -->
        <div
          v-if="activeBatchFilename"
          class="card flex items-center gap-2 px-3 py-2"
        >
          <span class="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400">
            {{ t("ops.showingBatch", { filename: activeBatchFilename }) }}
          </span>
          <button
            type="button"
            class="shrink-0 text-xs font-medium text-blue-600 dark:text-blue-400"
            @click="batchFilterId = null"
          >
            {{ t("ops.clearBatchFilter") }}
          </button>
        </div>

        <p
          v-if="deleteError"
          class="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/60 dark:text-red-300"
        >
          {{ t("ops.deleteSelectedFailed", { message: deleteError }) }}
        </p>

        <template v-if="monthGroups.length > 0">
          <section
            v-for="group in monthGroups"
            :key="group.month"
            class="card overflow-hidden"
          >
            <div class="label border-b border-gray-100 px-4 py-2.5 dark:border-white/5">
              {{ monthLabel(group.month) }}
            </div>
            <ul class="divide-y divide-gray-100 dark:divide-gray-800">
              <li
                v-for="row in group.rows"
                :key="row.op.id"
                class="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-gray-50 active:bg-gray-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
                tabindex="0"
                :role="selectMode ? undefined : 'button'"
                @click="rowClicked(row.op)"
                @keydown.enter.prevent="rowClicked(row.op)"
                @keydown.space.prevent="rowClicked(row.op)"
              >
                <span
                  v-if="selectMode"
                  role="checkbox"
                  :aria-checked="selectedIds.has(row.op.id)"
                  :aria-label="row.ticker ?? row.accountName"
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors"
                  :class="
                    selectedIds.has(row.op.id)
                      ? 'border-blue-600 bg-blue-600'
                      : 'border-gray-300 dark:border-gray-600'
                  "
                >
                  <svg
                    v-if="selectedIds.has(row.op.id)"
                    viewBox="0 0 24 24"
                    class="h-3 w-3 text-white"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="3"
                    aria-hidden="true"
                  >
                    <path d="M5 13l4 4L19 7" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </span>
                <div class="min-w-0 flex-1">
                  <div class="text-sm text-gray-900 dark:text-gray-100">
                    {{ t(`types.${row.op.type}`, row.op.type) }}
                    <span v-if="row.ticker" class="font-medium"> · {{ row.ticker }}</span>
                    <span
                      v-if="row.op.source === 'manual'"
                      role="img"
                      class="ml-1 inline-flex align-middle text-gray-400"
                      :title="t('ops.manualSource')"
                      :aria-label="t('ops.manualSource')"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        class="h-3.5 w-3.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        aria-hidden="true"
                      >
                        <path
                          d="M10.05 4.575a1.575 1.575 0 1 0-3.15 0v3m3.15-3v-1.5a1.575 1.575 0 0 1 3.15 0v1.5m-3.15 0 .075 5.925m3.075.75V4.575m0 0a1.575 1.575 0 0 1 3.15 0V15M6.9 7.575a1.575 1.575 0 1 0-3.15 0v8.175a6.75 6.75 0 0 0 6.75 6.75h2.018a5.25 5.25 0 0 0 3.712-1.538l1.732-1.732a5.25 5.25 0 0 0 1.538-3.712l.003-2.024a.668.668 0 0 1 .198-.471 1.575 1.575 0 1 0-2.228-2.228 3.818 3.818 0 0 0-1.12 2.687M6.9 7.575V12m6.27 4.318A4.49 4.49 0 0 1 16.35 15m.002 0h-.002"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                  </div>
                  <div class="line-clamp-2 text-xs text-gray-500 dark:text-gray-400">
                    {{ formatSmartDate(row.op.op_date, ui.localeTag, smartLabels) }} ·
                    {{ row.accountName }}
                    <span v-if="row.op.comment"> · {{ row.op.comment }}</span>
                  </div>
                </div>
                <span class="shrink-0 text-sm tabular-nums text-gray-900 dark:text-gray-100">
                  {{ formatMoney(row.op.amount, row.op.currency, ui.localeTag) }}
                </span>
              </li>
            </ul>
          </section>
        </template>
        <div ref="sentinel" class="h-1" aria-hidden="true" />
        <p v-if="filteredRows.length === 0" class="py-6 text-center text-sm text-gray-400">
          {{ t("ops.noOperations") }}
        </p>

        <!-- Multiselect action bar — floats above the tabbar while selecting. -->
        <div
          v-if="selectMode"
          class="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 px-4 md:bottom-4"
        >
          <div class="card flex items-center gap-2 px-3 py-2.5 shadow-lg">
            <span
              aria-live="polite"
              class="shrink-0 text-sm font-medium text-gray-900 dark:text-gray-100"
            >
              {{ t("ops.selectedCount", { count: selectedCount }) }}
            </span>
            <div class="flex-1" />
            <Button
              small
              outline
              rounded
              :disabled="filteredRows.length === 0"
              @click="selectAllVisible"
            >
              {{ t("ops.selectAllVisible") }}
            </Button>
            <Button
              small
              outline
              rounded
              color="red"
              :disabled="selectedCount === 0 || deleting"
              @click="deleteSelected"
            >
              {{ t("common.delete") }}
            </Button>
          </div>
        </div>
      </template>

      <!-- ---------------- INCOME ---------------- -->
      <template v-else-if="segment === 'income'">
        <div class="flex gap-2 overflow-x-auto px-1 py-1">
          <FilterChip
            :active="portfolio.year === null"
            @click="portfolio.setYear(null)"
          >
            {{ t("ops.allYears") }}
          </FilterChip>
          <FilterChip
            v-for="y in portfolio.years"
            :key="y"
            :active="portfolio.year === y"
            @click="portfolio.setYear(y)"
          >
            {{ y }}
          </FilterChip>
        </div>

        <div
          v-if="portfolio.income.length > 0"
          class="card overflow-hidden"
        >
          <ul class="divide-y divide-gray-100 dark:divide-gray-800">
            <li
              v-for="item in portfolio.income"
              :key="item.key"
              class="px-4 py-2.5"
            >
              <div class="text-sm font-medium text-gray-900 dark:text-gray-100">
                {{ incomeLabel(item.key) }}
              </div>
              <div class="mt-1 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span class="text-gray-500 dark:text-gray-400">{{ t("ops.dividends") }}</span>
                  <div class="tabular-nums text-gray-900 dark:text-gray-100">
                    {{ formatMoney(item.dividends, currencyOf, ui.localeTag) }}
                  </div>
                </div>
                <div>
                  <span class="text-gray-500 dark:text-gray-400">{{ t("ops.fees") }}</span>
                  <div class="tabular-nums text-gray-900 dark:text-gray-100">
                    {{ formatMoney(item.fees, currencyOf, ui.localeTag) }}
                  </div>
                </div>
                <div>
                  <span class="text-gray-500 dark:text-gray-400">{{ t("ops.realized") }}</span>
                  <div class="tabular-nums text-gray-900 dark:text-gray-100">
                    {{ formatMoney(item.realized, currencyOf, ui.localeTag) }}
                  </div>
                </div>
              </div>
            </li>
          </ul>
        </div>
        <p v-else class="py-6 text-center text-sm text-gray-400">
          {{ t("ops.noIncome") }}
        </p>
      </template>

      <!-- ---------------- REALIZED ---------------- -->
      <template v-else>
        <div class="flex gap-2 overflow-x-auto px-1 py-1">
          <FilterChip
            :active="portfolio.year === null"
            @click="portfolio.setYear(null)"
          >
            {{ t("ops.allYears") }}
          </FilterChip>
          <FilterChip
            v-for="y in portfolio.years"
            :key="y"
            :active="portfolio.year === y"
            @click="portfolio.setYear(y)"
          >
            {{ y }}
          </FilterChip>
        </div>

        <div
          v-if="portfolio.realized.length > 0"
          class="card overflow-hidden"
        >
          <ul class="divide-y divide-gray-100 dark:divide-gray-800">
            <li
              v-for="(trade, idx) in portfolio.realized"
              :key="`${trade.op_date}-${trade.ticker}-${idx}`"
              class="flex items-center justify-between gap-3 px-4 py-2.5"
            >
              <div class="min-w-0">
                <div class="text-sm text-gray-900 dark:text-gray-100">
                  {{ trade.ticker }}
                </div>
                <div class="text-xs text-gray-500 dark:text-gray-400">
                  {{ formatSmartDate(trade.op_date, ui.localeTag, smartLabels) }} ·
                  {{ formatAmount(trade.quantity, ui.localeTag) }} ×
                  {{ formatMoney(trade.price, currencyOf, ui.localeTag) }}
                </div>
              </div>
              <span class="shrink-0 text-sm tabular-nums text-gray-900 dark:text-gray-100">
                {{ formatMoney(trade.realized, currencyOf, ui.localeTag) }}
              </span>
            </li>
          </ul>
        </div>
        <p v-else class="py-6 text-center text-sm text-gray-400">
          {{ t("ops.noRealized") }}
        </p>
      </template>
    </main>

    <!-- New operation (moved from the Capital screen FAB); hidden while
         multiselect is active — its action bar occupies the same strip. -->
    <Fab
      v-if="data.accounts.length > 0 && !selectMode"
      class="fixed right-4 z-30 bottom-[calc(5rem+env(safe-area-inset-bottom))]"
      :aria-label="t('ops.addOperation')"
      @click="newOpen = true"
    >
      <span class="text-lg leading-none">+</span>
    </Fab>

    <!-- Operation edit / new sheets (closed BottomSheets render nothing) -->
    <OperationSheet :opened="editOpen" :op="editOp" @close="editOpen = false" />
    <OperationSheet :opened="newOpen" :op="null" @close="newOpen = false" />

    <!-- Ledger filters: account / type / year in one sheet (chips wrap —
         10 types never fit a row on a phone). -->
    <BottomSheet :opened="filtersOpen" :title="t('filters.title')" @close="filtersOpen = false">
      <div class="flex flex-col gap-4 p-4">
        <div>
          <div class="label mb-2">{{ t("ops.account") }}</div>
          <div class="flex flex-wrap gap-2">
            <FilterChip :active="ops.effectiveAccountFilter === null" @click="ops.setAccount(null)">
              {{ t("ops.allAccounts") }}
            </FilterChip>
            <FilterChip
              v-for="acc in data.accounts"
              :key="acc.id"
              :active="ops.effectiveAccountFilter === acc.id"
              @click="ops.setAccount(acc.id)"
            >
              {{ acc.name }}
            </FilterChip>
          </div>
        </div>
        <div>
          <div class="label mb-2">{{ t("ops.type") }}</div>
          <div class="flex flex-wrap gap-2">
            <FilterChip :active="ops.typeFilter === null" @click="ops.setType(null)">
              {{ t("ops.allTypes") }}
            </FilterChip>
            <FilterChip
              v-for="type in OPERATION_TYPES"
              :key="type"
              :active="ops.typeFilter === type"
              @click="ops.setType(type)"
            >
              {{ t(`types.${type}`) }}
            </FilterChip>
          </div>
        </div>
        <div v-if="ops.years.length > 0">
          <div class="label mb-2">{{ t("ops.year") }}</div>
          <div class="flex flex-wrap gap-2">
            <FilterChip :active="ops.effectiveYearFilter === null" @click="ops.setYear(null)">
              {{ t("ops.allYears") }}
            </FilterChip>
            <FilterChip
              v-for="y in ops.years"
              :key="y"
              :active="ops.effectiveYearFilter === y"
              @click="ops.setYear(y)"
            >
              {{ y }}
            </FilterChip>
          </div>
        </div>
        <div>
          <Button v-if="activeFilterCount > 0" small outline rounded @click="resetFilters()">
            {{ t("filters.reset") }}
          </Button>
        </div>
      </div>
    </BottomSheet>

    <!-- Finam import: account picker + file -->
    <BottomSheet
      :opened="importSheetOpen"
      :title="t('ops.importFinam')"
      @close="importSheetOpen = false"
    >
      <div class="p-4">
        <p class="text-xs text-gray-500 dark:text-gray-400">
            {{ t("ops.importHint") }}
          </p>
        <p class="mt-1 text-xs text-gray-400 dark:text-gray-500">
            {{ t("ops.importDropHint") }}
          </p>
          <ul class="mt-3 divide-y divide-gray-100 dark:divide-gray-800">
            <li v-for="acc in data.brokerAccounts" :key="acc.id">
              <button
                type="button"
                class="flex w-full items-center justify-between rounded-lg px-2 py-3 text-sm transition-colors duration-150 disabled:opacity-40"
                :class="dropAccountId === acc.id ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-200' : 'text-gray-900 dark:text-gray-100'"
                :disabled="importing"
                @click="importAccountId = acc.id; pickFile()"
                @dragover.prevent="dropAccountId = acc.id"
                @dragleave="dropAccountId = null"
                @drop.prevent="onDropFile(acc.id, $event)"
              >
                {{ acc.name }}
                <span class="text-xs text-gray-400">{{ acc.currency }}</span>
              </button>
            </li>
          </ul>
          <p v-if="importError" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/60 dark:text-red-300">
            {{ importError }}
          </p>
          <input ref="fileInput" type="file" accept=".csv,text/csv" class="hidden" @change="onFile" />
        </div>
    </BottomSheet>

    <!-- Import result toast-sheet -->
    <BottomSheet
      :opened="importResult !== null"
      :title="t('ops.importDone')"
      @close="importResult = null"
    >
      <div v-if="importResult" class="p-4 text-center">
        <p class="text-sm text-gray-500 dark:text-gray-400">
            {{ t("ops.importStats", {
              inserted: importResult.rows_inserted,
              skipped: importResult.rows_skipped,
              failed: importResult.rows_failed,
            }) }}
          </p>
          <Button filled rounded class="mt-4" @click="importResult = null">
            {{ t("common.close") }}
          </Button>
        </div>
    </BottomSheet>

    <!-- Import history: batches with linked-row counts, show-rows filter, revert -->
    <BottomSheet
      :opened="historyOpen"
      :title="t('ops.importHistory')"
      @close="historyOpen = false"
    >
      <div class="p-4">
        <p
          v-if="revertError"
          class="mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/60 dark:text-red-300"
        >
          {{ revertError }}
        </p>
        <p
          v-if="revertDoneMsg"
          class="mb-2 rounded-lg bg-green-50 px-3 py-2 text-xs text-green-700 dark:bg-green-950/60 dark:text-green-300"
        >
          {{ revertDoneMsg }}
        </p>
        <p v-if="historyBatches.length === 0" class="py-4 text-center text-sm text-gray-400">
          {{ t("ops.historyEmpty") }}
        </p>
        <ul v-else class="divide-y divide-gray-100 dark:divide-gray-800">
          <li v-for="batch in historyBatches" :key="batch.id" class="py-3">
            <div class="flex items-center justify-between gap-2">
              <span class="min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">
                {{ batch.filename }}
              </span>
              <span
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium"
                :class="
                  batch.reverted_at
                    ? 'bg-gray-100 text-gray-500 dark:bg-white/10 dark:text-gray-400'
                    : 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                "
              >
                {{ batch.reverted_at ? t("ops.reverted") : t("ops.activeBatch") }}
              </span>
            </div>
            <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {{ batchDate(batch.created_at) }} ·
              {{ t("ops.importStats", {
                inserted: batch.rows_inserted,
                skipped: batch.rows_skipped,
                failed: batch.rows_failed,
              }) }}
            </div>
            <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {{ t("ops.linkedCount", { count: linkedCounts.get(batch.id) ?? 0 }) }}
            </div>
            <div class="mt-2 flex gap-2">
              <Button
                v-if="batchFilterId === batch.id"
                small
                inline
                filled
                rounded
                @click="toggleBatchFilter(batch)"
              >
                {{ t("ops.showing") }}
              </Button>
              <Button
                v-else
                small
                inline
                outline
                rounded
                :disabled="(linkedCounts.get(batch.id) ?? 0) === 0"
                @click="toggleBatchFilter(batch)"
              >
                {{ t("ops.showRows") }}
              </Button>
              <Button
                small
                inline
                outline
                rounded
                color="red"
                :disabled="
                  Boolean(batch.reverted_at) ||
                  (linkedCounts.get(batch.id) ?? 0) === 0 ||
                  revertingBatchId !== null
                "
                @click="revertBatch(batch)"
              >
                {{ t("ops.revert") }}
              </Button>
            </div>
          </li>
        </ul>
      </div>
    </BottomSheet>
  </div>
</template>