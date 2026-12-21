/**
 * Local test dataset for clicking through every screen with known numbers.
 * Dev-only seed (Settings → Advanced): every id starts with `test-`, every
 * ticker is synthetic (TSBER/TGAZP/… never collide with real MOEX tickers or
 * the `&ticker` unique index), and load/clear are id-scoped — real rows are
 * never touched. Numbers are hand-computed and pinned by
 * `__tests__/testData.test.ts`; valuation date is the fixed TEST_AS_OF.
 *
 * Cases covered: partial sell (avg-cost), sold-out position (showSold),
 * split/spinoff/merge corp actions, net dividend with withheld tax, fee/tax
 * ops, missing price (identity gap + missing_prices flag), USD broker FX
 * conversion, crypto via USDT routing, payable negative haircut, formula
 * account (+ skipFormulas), capital-excluded account, past-due goal.
 */
import { db } from "@core/db/schema";
import type {
  AccountRecord,
  BalanceSnapshotRecord,
  FxRateRecord,
  GoalRecord,
  InstrumentRecord,
  OperationRecord,
  PriceRecord,
} from "@core/db/records";
import type { ReadData } from "@core/domain/readData";

/** Fixed valuation date — all prices/balances predate it, assertions are stable. */
export const TEST_AS_OF = "2026-12-01";

/** Placeholder timestamps — read models never touch created/local_updated. */
const TS = "2026-01-01T00:00:00";

function account(
  id: string,
  name: string,
  kind: AccountRecord["kind"],
  currency: string,
  extra: Partial<AccountRecord> = {},
): AccountRecord {
  return {
    id,
    name,
    kind,
    currency,
    include_in_capital: true,
    haircut_pct: "0",
    commission_pct: null,
    tax_pct: null,
    note: "Тестовые данные / test data",
    formula: null,
    parent_id: null,
    created_at: TS,
    local_updated_at: TS,
    ...extra,
  };
}

function instrument(id: string, ticker: string, name: string, currency: string, sector: string | null = null): InstrumentRecord {
  return {
    id,
    ticker,
    name,
    short_name: null,
    lat_name: null,
    issue_name: null,
    isin: null,
    reg_number: null,
    type_name: "common",
    sec_type: null,
    face_value: null,
    list_level: null,
    mic: null,
    sector,
    currency,
    aliases: [],
    moex_updated_at: null,
    created_at: TS,
    local_updated_at: TS,
  };
}

function operation(
  id: string,
  accountId: string,
  seq: number,
  opDate: string,
  type: OperationRecord["type"],
  instrumentId: string | null,
  extra: Partial<OperationRecord> = {},
): OperationRecord {
  return {
    id,
    account_id: accountId,
    op_date: opDate,
    op_time: null,
    seq,
    type,
    instrument_id: instrumentId,
    quantity: null,
    price: null,
    amount: "0",
    currency: "RUB",
    dividend_gross: null,
    tax: null,
    comment: "test",
    source: "manual",
    source_hash: null,
    import_batch_id: null,
    created_at: TS,
    local_updated_at: TS,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Accounts — 6 capital leaves + 1 excluded
// ---------------------------------------------------------------------------

export const testAccounts: AccountRecord[] = [
  account("test-acc-brub", "TEST: Брокер RUB", "broker", "RUB"),
  account("test-acc-brusd", "TEST: Брокер USD", "broker", "USD"),
  account("test-acc-bank", "TEST: Банк", "bank", "RUB"),
  account("test-acc-crypto", "TEST: Крипта TSTC", "crypto", "TSTC"),
  // haircut_pct is a FRACTION (mirrors Python `native * (1 - haircut)`): "0.2" = 20%.
  account("test-acc-payable", "TEST: Долг", "payable", "RUB", { haircut_pct: "0.2" }),
  account("test-acc-formula", "TEST: Формула", "bank", "RUB", { formula: "=10000 + 500 * 2" }),
  account("test-acc-hidden", "TEST: Скрытый счёт", "bank", "RUB", { include_in_capital: false }),
];

// ---------------------------------------------------------------------------
// Instruments — synthetic tickers; TNP intentionally gets NO price row
// ---------------------------------------------------------------------------

export const testInstruments: InstrumentRecord[] = [
  instrument("test-inst-sber", "TSBER", "TEST: Сбербанк", "RUB", "financials"),
  instrument("test-inst-gazp", "TGAZP", "TEST: Газпром", "RUB", "energy"),
  instrument("test-inst-old", "TOLD", "TEST: Проданный", "RUB"),
  instrument("test-inst-sp", "TSP", "TEST: Сплит", "RUB"),
  instrument("test-inst-spn", "TSPN", "TEST: Спинофф", "RUB"),
  instrument("test-inst-np", "TNP", "TEST: Без цены", "RUB"),
  instrument("test-inst-usd", "TUSD", "TEST: Dollar Co", "USD"),
  instrument("test-inst-crypto", "TSTC-USDT", "TEST: TSTC", "USD"),
];

// ---------------------------------------------------------------------------
// Operations — broker RUB ledger walks every replay branch
// ---------------------------------------------------------------------------

const BRUB = "test-acc-brub";

export const testOperations: OperationRecord[] = [
  // Funding + buys
  operation("test-op-00", BRUB, 0, "2025-05-30", "deposit", null, { amount: "50000" }),
  operation("test-op-01", BRUB, 1, "2025-06-01", "buy", "test-inst-sber", {
    quantity: "100", price: "250", amount: "25000",
  }),
  operation("test-op-02", BRUB, 2, "2025-06-15", "buy", "test-inst-gazp", {
    quantity: "50", price: "150", amount: "7500",
  }),
  operation("test-op-03", BRUB, 3, "2025-07-01", "buy", "test-inst-old", {
    quantity: "10", price: "100", amount: "1000",
  }),
  // Partial sell (realized 40×(300−250)=2000) and full sell-out (realized −100)
  operation("test-op-04", BRUB, 4, "2025-08-01", "sell", "test-inst-sber", {
    quantity: "40", price: "300", amount: "12000",
  }),
  operation("test-op-05", BRUB, 5, "2025-08-15", "sell", "test-inst-old", {
    quantity: "10", price: "90", amount: "900",
  }),
  // Net dividend: received 1120, gross 1400, withheld tax 280 (tracked separately)
  operation("test-op-06", BRUB, 6, "2025-09-01", "dividend", "test-inst-sber", {
    amount: "1120", dividend_gross: "1400", tax: "280",
  }),
  operation("test-op-07", BRUB, 7, "2025-09-15", "fee", null, { amount: "100" }),
  // Bought, never priced → missing_price + identity gap of −1000
  operation("test-op-08", BRUB, 8, "2025-10-01", "buy", "test-inst-np", {
    quantity: "5", price: "200", amount: "1000",
  }),
  // Corp actions: buy → 1:2 split (+20, avg dilutes 500→250) → spinoff child
  operation("test-op-09", BRUB, 9, "2025-11-01", "buy", "test-inst-sp", {
    quantity: "20", price: "500", amount: "10000",
  }),
  operation("test-op-10", BRUB, 10, "2025-11-15", "split", "test-inst-sp", {
    quantity: "20", amount: "0",
  }),
  operation("test-op-11", BRUB, 11, "2025-12-01", "spinoff", "test-inst-spn", {
    quantity: "10", amount: "0",
  }),
  // Merge cancels 4 of the 10 spinoff shares → 6 remain at zero cost
  operation("test-op-12", BRUB, 12, "2026-06-01", "merge", "test-inst-spn", {
    quantity: "-4", amount: "0",
  }),
  // Second partial sell (realized 20×(320−250)=1400) + cash tax op
  operation("test-op-13", BRUB, 13, "2026-07-01", "sell", "test-inst-sber", {
    quantity: "20", price: "320", amount: "6400",
  }),
  operation("test-op-14", BRUB, 14, "2026-08-01", "tax", null, { amount: "500" }),
  // USD broker — FX conversion case (capital converts at the as-of rate)
  operation("test-op-20", "test-acc-brusd", 0, "2025-06-01", "buy", "test-inst-usd", {
    quantity: "10", price: "100", amount: "1000", currency: "USD",
  }),
  // Bank ledger rows — capital uses the balance snapshot, not these ops
  operation("test-op-30", "test-acc-bank", 0, "2025-06-01", "deposit", null, { amount: "500000" }),
  operation("test-op-31", "test-acc-bank", 1, "2025-07-01", "withdrawal", null, { amount: "50000" }),
  operation("test-op-32", "test-acc-bank", 2, "2026-01-01", "deposit", null, { amount: "100000" }),
];

// ---------------------------------------------------------------------------
// Prices @ 2026-11-30 (latest ≤ TEST_AS_OF); TNP has NO row on purpose
// ---------------------------------------------------------------------------

function price(instrumentId: string, value: string): PriceRecord {
  return {
    id: `test-price-${instrumentId}`,
    instrument_id: instrumentId,
    date: "2026-11-30",
    price: value,
    source: "manual",
    local_updated_at: TS,
  };
}

export const testPrices: PriceRecord[] = [
  price("test-inst-sber", "310"),
  price("test-inst-gazp", "160"),
  price("test-inst-old", "95"),
  price("test-inst-sp", "240"),
  price("test-inst-spn", "50"),
  price("test-inst-usd", "110"),
  price("test-inst-crypto", "95000"),
];

// ---------------------------------------------------------------------------
// FX — CBR rows; USD 95 is the newest ≤ TEST_AS_OF (used for all conversion)
// ---------------------------------------------------------------------------

export const testFxRates: FxRateRecord[] = [
  { id: "test-fx-usd-old", currency: "USD", date: "2025-06-01", rub_per_unit: "90", source: "cbr", local_updated_at: TS },
  { id: "test-fx-usd-new", currency: "USD", date: "2026-11-01", rub_per_unit: "95", source: "cbr", local_updated_at: TS },
  { id: "test-fx-eur", currency: "EUR", date: "2026-11-01", rub_per_unit: "105", source: "cbr", local_updated_at: TS },
];

// ---------------------------------------------------------------------------
// Balance snapshots @ 2026-11-30 — drive capital for non-broker accounts
// ---------------------------------------------------------------------------

export const testBalances: BalanceSnapshotRecord[] = [
  { id: "test-bal-bank", account_id: "test-acc-bank", date: "2026-11-30", amount: "550000.00", local_updated_at: TS },
  { id: "test-bal-crypto", account_id: "test-acc-crypto", date: "2026-11-30", amount: "0.5", local_updated_at: TS },
  { id: "test-bal-payable", account_id: "test-acc-payable", date: "2026-11-30", amount: "-25000.00", local_updated_at: TS },
];

// ---------------------------------------------------------------------------
// Goals — local-only; one reachable capital goal, one past-due dividends goal
// ---------------------------------------------------------------------------

export const testGoals: GoalRecord[] = [
  {
    id: "test-goal-capital",
    name: "TEST: Капитал 10 млн",
    type: "capital",
    amount: "10000000",
    currency: "RUB",
    target_date: "2027-12-01",
    monthly_topup: "50000",
    note: null,
    created_at: TS,
    local_updated_at: TS,
  },
  {
    id: "test-goal-overdue",
    name: "TEST: Дивиденды (просрочен)",
    type: "dividends",
    amount: "20000",
    currency: "RUB",
    target_date: "2026-01-01",
    monthly_topup: "0",
    note: null,
    created_at: TS,
    local_updated_at: TS,
  },
];

/** Full ReadData for the domain builders (pure — no DB access). */
export function buildTestData(): ReadData {
  return {
    accounts: testAccounts,
    instruments: testInstruments,
    operations: testOperations,
    prices: testPrices,
    fxRates: testFxRates,
    balances: testBalances,
  };
}

// ---------------------------------------------------------------------------
// Dexie load/clear — id-scoped, real rows untouched
// ---------------------------------------------------------------------------

const TABLES = [
  db.accounts,
  db.instruments,
  db.operations,
  db.prices,
  db.fx_rates,
  db.balance_snapshots,
  db.goals,
] as const;

const ID_SETS = [
  testAccounts.map((r) => r.id),
  testInstruments.map((r) => r.id),
  testOperations.map((r) => r.id),
  testPrices.map((r) => r.id),
  testFxRates.map((r) => r.id),
  testBalances.map((r) => r.id),
  testGoals.map((r) => r.id),
] as const;

/** Idempotent: bulkPut overwrites prior test rows with the same ids. */
export async function loadTestData(): Promise<void> {
  await db.transaction("rw", [...TABLES], async () => {
    await db.accounts.bulkPut(testAccounts);
    await db.instruments.bulkPut(testInstruments);
    await db.operations.bulkPut(testOperations);
    await db.prices.bulkPut(testPrices);
    await db.fx_rates.bulkPut(testFxRates);
    await db.balance_snapshots.bulkPut(testBalances);
    await db.goals.bulkPut(testGoals);
  });
}

/** Deletes exactly the dataset's ids (id-scoped; real rows untouched). */
export async function clearTestData(): Promise<void> {
  await db.transaction("rw", [...TABLES], async () => {
    for (let i = 0; i < TABLES.length; i += 1) {
      await TABLES[i].bulkDelete(ID_SETS[i]);
    }
  });
}