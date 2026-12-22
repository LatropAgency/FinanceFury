/**
 * Record store — the client-side replacement for the React app's RTK slices
 * that fetched from the backend API. Owns the full ReadData in memory (Dexie
 * is the durable store) and exposes CRUD actions that write through and
 * reload the affected table. All domain builders (capital/portfolio/ledger)
 * are pure over `readData`, so the page stores derive reactively from here.
 *
 * Money invariant: quantity/price/amount/haircut_pct/rub_per_unit/face_value
 * are decimal STRINGS (see @core/db/records.ts).
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { db } from "@core/db/schema";
import { importBalancesCsv, revertImportBatch } from "@core/db/balances";
import { orphanDividendRelinks } from "@core/domain/finam";
import type { ReadData } from "@core/domain/readData";
import type {
  AccountKind,
  AccountRecord,
  BalanceSnapshotRecord,
  FxRateRecord,
  GoalRecord,
  GoalType,
  ImportBatchRecord,
  InstrumentRecord,
  OperationRecord,
  OperationType,
  PriceRecord,
} from "@core/db/records";
import { newId, nowIso } from "@/utils/time";
import { fetchIssCard, loadMoexSecIndex, type MoexSecInfo } from "@/quotes/instruments";

export interface AccountInput {
  name: string;
  kind: AccountKind;
  currency: string;
  include_in_capital?: boolean;
  haircut_pct?: string;
  commission_pct?: string | null;
  tax_pct?: string | null;
  note?: string | null;
  formula?: string | null;
  parent_id?: string | null;
}

export interface OperationInput {
  account_id: string;
  op_date: string;
  op_time?: string | null;
  type: OperationType;
  /** Ticker resolved/created via ensureInstrument; ignored for cash-flow types. */
  ticker?: string | null;
  quantity?: string | null;
  price?: string | null;
  amount: string;
  currency: string;
  dividend_gross?: string | null;
  tax?: string | null;
  comment?: string | null;
}

/** Savings goal (not part of ReadData; rides Drive snapshots from v2 on). */
export interface GoalInput {
  name: string;
  type: GoalType;
  /** Broker account the goal tracks (progress base + dividend scope). */
  account_id: string;
  /** Target amount, decimal string. */
  amount: string;
  /** Currency code of amount/monthly_topup (e.g. "RUB"). */
  currency: string;
  target_date: string;
  /** Monthly contribution, decimal string ("0" = none). */
  monthly_topup?: string;
  note?: string | null;
}

export const useDataStore = defineStore("data", () => {
  const accounts = ref<AccountRecord[]>([]);
  const instruments = ref<InstrumentRecord[]>([]);
  const operations = ref<OperationRecord[]>([]);
  const importBatches = ref<ImportBatchRecord[]>([]);
  const prices = ref<PriceRecord[]>([]);
  const fxRates = ref<FxRateRecord[]>([]);
  const balanceSnapshots = ref<BalanceSnapshotRecord[]>([]);
  const goals = ref<GoalRecord[]>([]);
  const loaded = ref(false);
  const loading = ref(false);
  /** Cached TQBR index for ticker autocomplete; loaded lazily on first use. */
  const moexSecIndex = ref<MoexSecInfo[]>([]);

  /** Single source for the pure domain builders (@core/domain/*). */
  const readData = computed<ReadData>(() => ({
    accounts: accounts.value,
    instruments: instruments.value,
    operations: operations.value,
    prices: prices.value,
    fxRates: fxRates.value,
    balances: balanceSnapshots.value,
  }));

  async function loadAll(): Promise<void> {
    loading.value = true;
    try {
      const [a, i, o, b, p, f, s, g] = await Promise.all([
        db.accounts.toArray(),
        db.instruments.toArray(),
        db.operations.toArray(),
        db.import_batches.toArray(),
        db.prices.toArray(),
        db.fx_rates.toArray(),
        db.balance_snapshots.toArray(),
        db.goals.toArray(),
      ]);
      accounts.value = a;
      instruments.value = i;
      operations.value = o;
      importBatches.value = b;
      prices.value = p;
      fxRates.value = f;
      balanceSnapshots.value = s;
      goals.value = g;
      // One-time backfill: finam dividend ops imported before the issuer
      // matcher handled comma-form comments carry no instrument_id; relink
      // them to existing instruments so dividends/charts include them.
      const relinks = orphanDividendRelinks(o, i);
      if (relinks.length > 0) {
        const now = nowIso();
        await db.transaction("rw", db.operations, async () => {
          for (const r of relinks) {
            const op = await db.operations.get(r.opId);
            if (op && !op.instrument_id) {
              op.instrument_id = r.instrumentId;
              op.local_updated_at = now;
              await db.operations.put(op);
            }
          }
        });
        operations.value = await db.operations.toArray();
      }
      loaded.value = true;
    } finally {
      loading.value = false;
    }
  }

  // --- per-table reloads (after targeted writes) ---------------------------
  async function reloadAccounts(): Promise<void> {
    accounts.value = await db.accounts.toArray();
  }
  async function reloadInstruments(): Promise<void> {
    instruments.value = await db.instruments.toArray();
  }
  async function reloadOperations(): Promise<void> {
    operations.value = await db.operations.toArray();
  }
  async function reloadImportBatches(): Promise<void> {
    importBatches.value = await db.import_batches.toArray();
  }
  async function reloadPrices(): Promise<void> {
    prices.value = await db.prices.toArray();
  }
  async function reloadFxRates(): Promise<void> {
    fxRates.value = await db.fx_rates.toArray();
  }
  async function reloadBalanceSnapshots(): Promise<void> {
    balanceSnapshots.value = await db.balance_snapshots.toArray();
  }
  async function reloadGoals(): Promise<void> {
    goals.value = await db.goals.toArray();
  }

  // --- derived lookups ------------------------------------------------------
  const accountById = computed(
    () => new Map(accounts.value.map((a) => [a.id, a] as const)),
  );
  /** Account ids that have at least one child (React's server-derived is_group). */
  const groupAccountIds = computed(() => {
    const set = new Set<string>();
    for (const a of accounts.value) {
      if (a.parent_id) set.add(a.parent_id);
    }
    return set;
  });
  /** Leaf brokers — React AppLayout filter `kind === "broker" && !is_group`. */
  const brokerAccounts = computed(() =>
    accounts.value.filter(
      (a) => a.kind === "broker" && !groupAccountIds.value.has(a.id),
    ),
  );
  const instrumentByTicker = computed(
    () => new Map(instruments.value.map((i) => [i.ticker.toUpperCase(), i] as const)),
  );

  /** Parent-chain ids for an account, nearest first (for broker-scoped filters). */
  function ancestorIds(accountId: string): string[] {
    const chain: string[] = [];
    let current = accountById.value.get(accountId);
    while (current?.parent_id) {
      chain.push(current.parent_id);
      current = accountById.value.get(current.parent_id);
    }
    return chain;
  }

  // --- account CRUD ---------------------------------------------------------
  async function upsertAccount(rec: AccountRecord): Promise<void> {
    await db.accounts.put(rec);
    await reloadAccounts();
  }

  async function createAccount(input: AccountInput): Promise<AccountRecord> {
    const now = nowIso();
    const rec: AccountRecord = {
      id: newId(),
      name: input.name.trim(),
      kind: input.kind,
      currency: input.currency.trim().toUpperCase() || "RUB",
      include_in_capital: input.include_in_capital ?? true,
      haircut_pct: input.haircut_pct ?? "0",
      commission_pct: input.commission_pct ?? null,
      tax_pct: input.tax_pct ?? null,
      note: input.note ?? null,
      formula: input.formula ?? null,
      parent_id: input.parent_id ?? null,
      created_at: now,
      local_updated_at: now,
    };
    await upsertAccount(rec);
    return rec;
  }

  /** Delete a leaf account and cascade its operations/balances/batches. */
  async function deleteAccount(accountId: string): Promise<void> {
    if (groupAccountIds.value.has(accountId)) {
      throw new Error("Account has child accounts; delete children first");
    }
    await db.transaction(
      "rw",
      [db.accounts, db.operations, db.balance_snapshots, db.import_batches],
      async () => {
        await db.operations.where("account_id").equals(accountId).delete();
        await db.balance_snapshots.where("account_id").equals(accountId).delete();
        await db.import_batches.where("account_id").equals(accountId).delete();
        await db.accounts.delete(accountId);
      },
    );
    await Promise.all([
      reloadAccounts(),
      reloadOperations(),
      reloadBalanceSnapshots(),
      reloadImportBatches(),
    ]);
  }

  // --- instrument helpers ----------------------------------------------------
  /** Find-or-create a minimal instrument row by ticker (case-insensitive). */
  async function ensureInstrument(
    ticker: string | null | undefined,
    currency = "RUB",
  ): Promise<InstrumentRecord | null> {
    const code = ticker?.trim().toUpperCase();
    if (!code) return null;
    const existing = instrumentByTicker.value.get(code);
    if (existing) return existing;
    const now = nowIso();
    const rec: InstrumentRecord = {
      id: newId(),
      ticker: code,
      name: null,
      short_name: null,
      lat_name: null,
      issue_name: null,
      isin: null,
      reg_number: null,
      type_name: null,
      sec_type: null,
      face_value: null,
      list_level: null,
      mic: null,
      sector: null,
      currency,
      aliases: [],
      moex_updated_at: null,
      created_at: now,
      local_updated_at: now,
    };
    await db.instruments.put(rec);
    await reloadInstruments();
    // Background-fill MOEX metadata (name/ISIN/type) for the brand-new ticker.
    void enrichInstrument(rec);
    return rec;
  }

  /** Patch an instrument's manual fields (P5: country tag). */
  async function updateInstrument(
    id: string,
    patch: Partial<Omit<InstrumentRecord, "id" | "created_at">>,
  ): Promise<void> {
    // Read the RAW record from Dexie, not the reactive store copy: spreading a
    // reactive proxy would carry nested reactive arrays (aliases) into put(),
    // which structuredClone rejects (DataCloneError).
    const existing = await db.instruments.get(id);
    if (!existing) throw new Error(`Instrument ${id} not found`);
    const updated: InstrumentRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      created_at: existing.created_at,
      local_updated_at: nowIso(),
    };
    await db.instruments.put(updated);
    await reloadInstruments();
  }

  // --- MOEX metadata enrichment (phase 5) -------------------------------------
  let secIndexLoaded = false;
  let secIndexLoading: Promise<void> | null = null;

  /** Load the TQBR autocomplete index once; an empty result retries next call. */
  function ensureMoexSecIndex(): Promise<void> {
    if (secIndexLoaded) return Promise.resolve();
    if (secIndexLoading !== null) return secIndexLoading;
    secIndexLoading = loadMoexSecIndex()
      .then((list) => {
        moexSecIndex.value = list;
        secIndexLoaded = list.length > 0;
      })
      .finally(() => {
        secIndexLoading = null;
      });
    return secIndexLoading;
  }

  /** 30-day gate on card enrichment — beyond it the card is refetched. */
  const MOEX_REFRESH_MS = 30 * 24 * 3_600_000;
  const enrichInflight = new Map<string, Promise<void>>();

  function moexStale(inst: InstrumentRecord): boolean {
    if (inst.moex_updated_at === null) return true;
    const age = Date.now() - Date.parse(inst.moex_updated_at);
    return !Number.isFinite(age) || age > MOEX_REFRESH_MS;
  }

  /**
   * Fill name/ISIN/type from the MOEX card when stale. Never throws — a failed
   * fetch leaves `moex_updated_at` null, so the next visit retries.
   */
  function enrichInstrument(inst: InstrumentRecord): Promise<void> {
    if (!moexStale(inst)) return Promise.resolve();
    const key = inst.ticker.toUpperCase();
    const running = enrichInflight.get(key);
    if (running) return running;
    const task = (async () => {
      const fields = await fetchIssCard(key);
      if (fields === null) return;
      await updateInstrument(inst.id, { ...fields, moex_updated_at: nowIso() });
    })()
      .catch(() => {})
      .finally(() => enrichInflight.delete(key));
    enrichInflight.set(key, task);
    return task;
  }

  // --- operation CRUD --------------------------------------------------------
  async function createOperation(input: OperationInput): Promise<OperationRecord> {
    const instrument = await ensureInstrument(input.ticker, input.currency);
    const now = nowIso();
    // seq keeps same-day ordering stable within an account.
    const seq = operations.value
      .filter((o) => o.account_id === input.account_id && o.op_date === input.op_date)
      .reduce((max, o) => Math.max(max, o.seq), 0) + 1;
    const rec: OperationRecord = {
      id: newId(),
      account_id: input.account_id,
      op_date: input.op_date,
      op_time: input.op_time ?? null,
      seq,
      type: input.type,
      instrument_id: instrument?.id ?? null,
      quantity: input.quantity ?? null,
      price: input.price ?? null,
      amount: input.amount,
      currency: input.currency,
      dividend_gross: input.dividend_gross ?? null,
      tax: input.tax ?? null,
      comment: input.comment ?? null,
      source: "manual",
      source_hash: null,
      import_batch_id: null,
      created_at: now,
      local_updated_at: now,
    };
    await db.operations.put(rec);
    await reloadOperations();
    return rec;
  }

  async function updateOperation(
    id: string,
    patch: Partial<Omit<OperationRecord, "id" | "created_at">>,
  ): Promise<void> {
    const existing = operations.value.find((o) => o.id === id);
    if (!existing) throw new Error(`Operation ${id} not found`);
    const updated: OperationRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      created_at: existing.created_at,
      local_updated_at: nowIso(),
    };
    await db.operations.put(updated);
    await reloadOperations();
  }

  async function deleteOperation(id: string): Promise<void> {
    await db.operations.delete(id);
    await reloadOperations();
  }

  /** Bulk delete (multiselect) — one transaction, one store reload. */
  async function deleteOperations(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await db.operations.bulkDelete([...ids]);
    await reloadOperations();
  }

  /** Bulk upsert (Finam/balances import path, P4b). */
  async function upsertOperations(recs: readonly OperationRecord[]): Promise<void> {
    if (recs.length === 0) return;
    await db.operations.bulkPut(recs as OperationRecord[]);
    await reloadOperations();
  }

  // --- quotes / fx / balances --------------------------------------------------
  async function upsertPrices(recs: readonly PriceRecord[]): Promise<void> {
    if (recs.length === 0) return;
    await db.prices.bulkPut(recs as PriceRecord[]);
    await reloadPrices();
  }

  async function upsertFxRates(recs: readonly FxRateRecord[]): Promise<void> {
    if (recs.length === 0) return;
    await db.fx_rates.bulkPut(recs as FxRateRecord[]);
    await reloadFxRates();
  }

  async function deleteFxRate(id: string): Promise<void> {
    await db.fx_rates.delete(id);
    await reloadFxRates();
  }

  async function upsertBalanceSnapshots(recs: readonly BalanceSnapshotRecord[]): Promise<void> {
    if (recs.length === 0) return;
    await db.balance_snapshots.bulkPut(recs as BalanceSnapshotRecord[]);
    await reloadBalanceSnapshots();
  }

  async function upsertImportBatch(rec: ImportBatchRecord): Promise<void> {
    await db.import_batches.put(rec);
    await reloadImportBatches();
  }

  /** Revert an import batch (core port of POST /imports/{id}/revert): deletes
   *  its operations and stamps `reverted_at`, then reloads both tables. */
  async function revertImport(batchId: string): Promise<ImportBatchRecord> {
    const batch = await revertImportBatch(batchId);
    await Promise.all([reloadOperations(), reloadImportBatches()]);
    return batch;
  }

  /** Import a balances CSV (core port of POST /imports/balances): snapshots +
   *  ImportBatch in one transaction, then reload both tables. */
  async function importBalances(
    accountId: string,
    content: string,
    filename: string | null,
  ): Promise<ImportBatchRecord> {
    const batch = await importBalancesCsv(accountId, content, filename);
    await Promise.all([reloadBalanceSnapshots(), reloadImportBatches()]);
    return batch;
  }

  // --- goal CRUD (not part of ReadData; rides Drive snapshots from v2 on) -----
  async function createGoal(input: GoalInput): Promise<GoalRecord> {
    const now = nowIso();
    const rec: GoalRecord = {
      id: newId(),
      name: input.name.trim(),
      type: input.type,
      account_id: input.account_id,
      amount: input.amount,
      currency: input.currency,
      target_date: input.target_date,
      monthly_topup: input.monthly_topup ?? "0",
      note: input.note ?? null,
      created_at: now,
      local_updated_at: now,
    };
    await db.goals.put(rec);
    await reloadGoals();
    return rec;
  }

  async function updateGoal(
    id: string,
    patch: Partial<Omit<GoalRecord, "id" | "created_at">>,
  ): Promise<void> {
    const existing = goals.value.find((g) => g.id === id);
    if (!existing) throw new Error(`Goal ${id} not found`);
    const updated: GoalRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      created_at: existing.created_at,
      local_updated_at: nowIso(),
    };
    await db.goals.put(updated);
    await reloadGoals();
  }

  async function deleteGoal(id: string): Promise<void> {
    await db.goals.delete(id);
    await reloadGoals();
  }

  return {
    // state
    accounts,
    instruments,
    operations,
    importBatches,
    prices,
    fxRates,
    balanceSnapshots,
    goals,
    loaded,
    loading,
    readData,
    // derived
    accountById,
    groupAccountIds,
    brokerAccounts,
    instrumentByTicker,
    ancestorIds,
    moexSecIndex,
    // actions
    loadAll,
    upsertAccount,
    createAccount,
    deleteAccount,
    ensureInstrument,
    updateInstrument,
    ensureMoexSecIndex,
    enrichInstrument,
    createOperation,
    updateOperation,
    deleteOperation,
    deleteOperations,
    upsertOperations,
    upsertPrices,
    upsertFxRates,
    deleteFxRate,
    upsertBalanceSnapshots,
    upsertImportBatch,
    revertImport,
    importBalances,
    createGoal,
    updateGoal,
    deleteGoal,
  };
});