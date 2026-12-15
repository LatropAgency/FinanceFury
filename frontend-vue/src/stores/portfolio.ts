/**
 * Portfolio tab store — replaces React portfolioSlice (server /portfolio/*).
 * Brokers are a facet, not a route: selectedBrokerId null = aggregate across
 * all leaf brokers. Per-broker read models come from @core/domain/portfolio;
 * aggregation sums decimal strings exactly (decimal.js). xirr is only defined
 * for a single broker (cash-flow replay is per-account).
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  buildIncome,
  buildPositions,
  buildRealized,
  buildSummary,
  operationYears,
} from "@core/domain/portfolio";
import type {
  BrokerSummaryOut,
  IncomeItemOut,
  PositionOut,
  RealizedTradeOut,
} from "@core/domain/portfolio";
import Decimal from "decimal.js";
import { persistedRef } from "@/utils/prefs";
import { useDataStore } from "./data";
import { useUiStore } from "./ui";

/** Money fields of BrokerSummaryOut that sum meaningfully across brokers. */
const SUM_FIELDS = [
  "cash",
  "market_value",
  "equity",
  "deposits",
  "withdrawals",
  "dividends",
  "fees",
  "taxes",
  "realized",
  "unrealized",
  "remaining_cost",
] as const;

export interface PortfolioTotals {
  cash: string;
  market_value: string;
  equity: string;
  deposits: string;
  withdrawals: string;
  dividends: string;
  fees: string;
  taxes: string;
  realized: string;
  unrealized: string;
  remaining_cost: string;
  missing_prices: string[];
}

export const usePortfolioStore = defineStore("portfolio", () => {
  const data = useDataStore();
  const ui = useUiStore();

  const selectedBrokerId = persistedRef<string | null>("portfolio.selectedBrokerId", null);
  const year = ref<number | null>(null);

  const brokers = computed(() => data.brokerAccounts);

  /** Effective broker scope: the selected leaf broker, or all of them. */
  const activeBrokerId = computed(() => {
    const sel = selectedBrokerId.value;
    if (sel && brokers.value.some((b) => b.id === sel)) return sel;
    return null;
  });

  const scopeBrokerIds = computed(() =>
    activeBrokerId.value ? [activeBrokerId.value] : brokers.value.map((b) => b.id),
  );

  /** Per-broker summaries for the current scope (display currency applied). */
  const perBroker = computed<BrokerSummaryOut[]>(() =>
    scopeBrokerIds.value.map((id) =>
      buildSummary(data.readData, id, ui.asOf, ui.displayCurrency),
    ),
  );

  const totals = computed<PortfolioTotals>(() => {
    const acc: Record<(typeof SUM_FIELDS)[number], string> = {
      cash: "0",
      market_value: "0",
      equity: "0",
      deposits: "0",
      withdrawals: "0",
      dividends: "0",
      fees: "0",
      taxes: "0",
      realized: "0",
      unrealized: "0",
      remaining_cost: "0",
    };
    for (const s of perBroker.value) {
      for (const f of SUM_FIELDS) {
        acc[f] = new Decimal(acc[f]).plus(s[f]).toString();
      }
    }
    return {
      ...acc,
      missing_prices: perBroker.value.flatMap((s) => s.missing_prices),
    };
  });

  /** xirr only for a single-broker scope (per-account cash-flow replay). */
  const xirr = computed<number | null>(() =>
    activeBrokerId.value ? (perBroker.value[0]?.xirr ?? null) : null,
  );

  const positions = computed<PositionOut[]>(() =>
    scopeBrokerIds.value.flatMap((id) =>
      buildPositions(data.readData, id, ui.asOf, { currency: ui.displayCurrency }),
    ),
  );

  /** Income items merged across brokers by group key (exact decimal sums). */
  const income = computed<IncomeItemOut[]>(() => {
    const merged = new Map<string, IncomeItemOut>();
    for (const id of scopeBrokerIds.value) {
      const items = buildIncome(data.readData, id, ui.asOf, {
        year: year.value,
        currency: ui.displayCurrency,
      });
      for (const item of items) {
        const existing = merged.get(item.key);
        if (existing) {
          existing.dividends = new Decimal(existing.dividends).plus(item.dividends).toString();
          existing.fees = new Decimal(existing.fees).plus(item.fees).toString();
          existing.realized = new Decimal(existing.realized).plus(item.realized).toString();
        } else {
          merged.set(item.key, { ...item });
        }
      }
    }
    return [...merged.values()];
  });

  const realized = computed<RealizedTradeOut[]>(() =>
    scopeBrokerIds.value
      .flatMap((id) =>
        buildRealized(data.readData, id, ui.asOf, {
          year: year.value,
          currency: ui.displayCurrency,
        }),
      )
      .sort((a, b) => (a.op_date < b.op_date ? 1 : a.op_date > b.op_date ? -1 : 0)),
  );

  /** Years with operations in scope — filter chips for income/realized. */
  const years = computed<number[]>(() => {
    const set = new Set<number>();
    for (const id of scopeBrokerIds.value) {
      for (const y of operationYears(data.readData, id, ui.asOf)) set.add(y);
    }
    return [...set].sort((a, b) => b - a);
  });

  function setBroker(brokerId: string | null): void {
    selectedBrokerId.value = brokerId;
  }

  function setYear(value: number | null): void {
    year.value = value;
  }

  return {
    selectedBrokerId,
    activeBrokerId,
    scopeBrokerIds,
    brokers,
    year,
    years,
    perBroker,
    totals,
    xirr,
    positions,
    income,
    realized,
    setBroker,
    setYear,
  };
});