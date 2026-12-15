/**
 * Repository-equivalent query helpers over in-memory record arrays.
 *
 * Mirrors the backend repositories (backend/app/repositories/*) so the read
 * models in ./portfolio.ts and ./capital.ts stay pure and testable against
 * Python ground truth:
 * - BalanceRepository.get_as_of / list_distinct_dates
 * - PriceRepository.get_as_of
 * - OperationRepository.list_for_account / list_distinct_dates / earliest_for_account
 * - AccountRepository.list_included_in_capital / child_counts_map
 * - InstrumentRepository.ticker_map
 *
 * Note: backend `list_for_account` has no ORDER BY, but every read-model
 * consumer either sorts explicitly or sums exactly (Decimal addition is
 * commutative), so outputs are order-independent — array order is safe.
 */
import type {
  AccountRecord,
  BalanceSnapshotRecord,
  FxRateRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
} from "../db/records";

export interface ReadData {
  accounts: readonly AccountRecord[];
  instruments: readonly InstrumentRecord[];
  operations: readonly OperationRecord[];
  prices: readonly PriceRecord[];
  fxRates: readonly FxRateRecord[];
  balances: readonly BalanceSnapshotRecord[];
}

/** AccountRepository.list_included_in_capital (order preserved from input). */
export function listIncludedInCapital(data: ReadData): AccountRecord[] {
  return data.accounts.filter((a) => a.include_in_capital);
}

/** AccountRepository.child_counts_map — counts over ALL accounts with parent_id. */
export function childCountsMap(data: ReadData): Map<string, number> {
  const counts = new Map<string, number>();
  for (const a of data.accounts) {
    if (a.parent_id !== null) {
      counts.set(a.parent_id, (counts.get(a.parent_id) ?? 0) + 1);
    }
  }
  return counts;
}

/** OperationRepository.list_for_account — filter by account, order preserved. */
export function opsForAccount(data: ReadData, accountId: string): OperationRecord[] {
  return data.operations.filter((op) => op.account_id === accountId);
}

/** OperationRepository.list_distinct_dates(account_id) — sorted ISO dates. */
export function distinctOpDates(data: ReadData, accountId: string): string[] {
  const dates = new Set<string>();
  for (const op of data.operations) {
    if (op.account_id === accountId) {
      dates.add(op.op_date);
    }
  }
  return [...dates].sort();
}

/** OperationRepository.earliest_for_account — min op_date or null. */
export function earliestOpDate(data: ReadData, accountId: string): string | null {
  let min: string | null = null;
  for (const op of data.operations) {
    if (op.account_id !== accountId) {
      continue;
    }
    if (min === null || op.op_date < min) {
      min = op.op_date;
    }
  }
  return min;
}

/** BalanceRepository.list_distinct_dates() — sorted ISO dates. */
export function distinctBalanceDates(data: ReadData): string[] {
  const dates = new Set<string>();
  for (const b of data.balances) {
    dates.add(b.date);
  }
  return [...dates].sort();
}

/** BalanceRepository.get_as_of — newest snapshot with date ≤ asOf (unique per account+date). */
export function balanceAsOf(
  data: ReadData,
  accountId: string,
  asOf: string,
): BalanceSnapshotRecord | null {
  let best: BalanceSnapshotRecord | null = null;
  for (const b of data.balances) {
    if (b.account_id !== accountId || b.date > asOf) {
      continue;
    }
    if (best === null || b.date > best.date) {
      best = b;
    }
  }
  return best;
}

/** PriceRepository.get_as_of — newest price with date ≤ asOf (unique per instrument+date). */
export function priceAsOf(
  data: ReadData,
  instrumentId: string,
  asOf: string,
): PriceRecord | null {
  let best: PriceRecord | null = null;
  for (const p of data.prices) {
    if (p.instrument_id !== instrumentId || p.date > asOf) {
      continue;
    }
    if (best === null || p.date > best.date) {
      best = p;
    }
  }
  return best;
}

/** InstrumentRepository.ticker_map — ticker → instrument (later rows win, like dict update). */
export function tickerMap(data: ReadData): Map<string, InstrumentRecord> {
  const map = new Map<string, InstrumentRecord>();
  for (const inst of data.instruments) {
    map.set(inst.ticker, inst);
  }
  return map;
}

/** Portfolio._account_currency — account currency uppercased, "RUB" when unknown. */
export function accountCurrency(data: ReadData, accountId: string): string {
  const account = data.accounts.find((a) => a.id === accountId);
  return account ? account.currency.toUpperCase() : "RUB";
}