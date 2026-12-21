/**
 * Operations tab store — replaces React operationsSlice (server /operations).
 * Client-side: filter/sort over the local record list using the pure ledger
 * ordering (@core/domain/ledger), enriched with ticker/instrument metadata.
 * CRUD lives in the data store; this store owns the filter state + views.
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { compareOperations } from "@core/domain/ledger";
import type { OperationRecord, OperationType } from "@core/db/records";
import { persistedRef } from "@/utils/prefs";
import { useDataStore } from "./data";
import { useUiStore } from "./ui";

export const OPERATION_TYPES: OperationType[] = [
  "buy",
  "sell",
  "deposit",
  "withdrawal",
  "dividend",
  "fee",
  "tax",
  "split",
  "spinoff",
  "merge",
];

export interface OperationRow {
  op: OperationRecord;
  ticker: string | null;
  instrumentName: string | null;
  accountName: string;
}

export const useOperationsStore = defineStore("operations", () => {
  const data = useDataStore();
  const ui = useUiStore();

  /** Account filter chip: null = all accounts. Persisted (facet, not route). */
  const accountFilter = persistedRef<string | null>("operations.accountFilter", null);
  const typeFilter = ref<OperationType | null>(null);
  const yearFilter = ref<number | null>(null);

  const instrumentById = computed(
    () => new Map(data.instruments.map((i) => [i.id, i] as const)),
  );

  /** Effective account scope — ignores a persisted id whose account is gone. */
  const effectiveAccountFilter = computed(() =>
    accountFilter.value && data.accountById.has(accountFilter.value)
      ? accountFilter.value
      : null,
  );

  /** Years present in the current account scope (filter chips). */
  const years = computed<number[]>(() => {
    const set = new Set<number>();
    for (const op of data.operations) {
      if (effectiveAccountFilter.value && op.account_id !== effectiveAccountFilter.value) {
        continue;
      }
      set.add(Number(op.op_date.slice(0, 4)));
    }
    return [...set].sort((a, b) => b - a);
  });

  /** Effective year scope — ignores a selected year absent from the current scope. */
  const effectiveYearFilter = computed(() =>
    yearFilter.value !== null && years.value.includes(yearFilter.value) ? yearFilter.value : null,
  );

  /** Filtered + ledger-ordered (newest first). */
  const rows = computed<OperationRow[]>(() => {
    const visible = data.operations.filter(
      (op) =>
        (!effectiveAccountFilter.value || op.account_id === effectiveAccountFilter.value) &&
        (!typeFilter.value || op.type === typeFilter.value) &&
        (effectiveYearFilter.value === null ||
          op.op_date.startsWith(`${effectiveYearFilter.value}-`)) &&
        op.op_date <= ui.asOf,
    );
    return visible
      .sort(compareOperations)
      .reverse()
      .map((op) => {
        const instrument = op.instrument_id
          ? instrumentById.value.get(op.instrument_id)
          : undefined;
        return {
          op,
          ticker: instrument?.ticker ?? null,
          instrumentName: instrument?.name ?? instrument?.short_name ?? null,
          accountName: data.accountById.get(op.account_id)?.name ?? "",
        };
      });
  });

  function setAccount(accountId: string | null): void {
    accountFilter.value = accountId;
  }

  function setType(type: OperationType | null): void {
    typeFilter.value = type;
  }

  function setYear(year: number | null): void {
    yearFilter.value = year;
  }

  return {
    accountFilter,
    effectiveAccountFilter,
    typeFilter,
    yearFilter,
    effectiveYearFilter,
    years,
    rows,
    setAccount,
    setType,
    setYear,
  };
});