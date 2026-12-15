/**
 * Capital tab store — replaces React capitalSlice (server /capital/* calls).
 * Pure derivations over the local ReadData via @core/domain/capital builders:
 * summary as-of a date, history over a resolved date range. as_of and display
 * currency are global view filters (ui store); the history range is persisted.
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  buildCapitalHistory,
  buildCapitalSummary,
  collectCapitalEventDates,
  resolveCapitalHistoryDates,
} from "@core/domain/capital";
import { resolvePresetRange, type HistoryRangePreset } from "@core/utils/dateRange";
import { persistedRef } from "@/utils/prefs";
import { useDataStore } from "./data";
import { useUiStore } from "./ui";

export const useCapitalStore = defineStore("capital", () => {
  const data = useDataStore();
  const ui = useUiStore();

  const historyRange = persistedRef<HistoryRangePreset>("capital.historyRange", "1y");
  const customFrom = ref<string | null>(null);
  const customTo = ref<string | null>(null);

  const summary = computed(() =>
    buildCapitalSummary(data.readData, ui.asOf, ui.displayCurrency),
  );

  /** Every date with a capital event — the candidate history spine. */
  const eventDates = computed(() => collectCapitalEventDates(data.readData));

  const historyDates = computed(() => {
    const opts =
      historyRange.value === "custom"
        ? {
            dateFrom: customFrom.value ?? undefined,
            dateTo: customTo.value ?? undefined,
            today: ui.asOf,
          }
        : (() => {
            const { from, to } = resolvePresetRange(historyRange.value, ui.asOf);
            return { dateFrom: from, dateTo: to, today: ui.asOf };
          })();
    return resolveCapitalHistoryDates(data.readData, opts);
  });

  const history = computed(() =>
    buildCapitalHistory(data.readData, historyDates.value, ui.displayCurrency),
  );

  function setHistoryRange(preset: HistoryRangePreset): void {
    historyRange.value = preset;
  }

  function setCustomRange(from: string | null, to: string | null): void {
    customFrom.value = from;
    customTo.value = to;
    historyRange.value = "custom";
  }

  return { historyRange, customFrom, customTo, summary, eventDates, historyDates, history, setHistoryRange, setCustomRange };
});