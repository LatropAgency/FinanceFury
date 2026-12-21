<script setup lang="ts">
/** Tab 4 — Settings: iOS-style grouped rows — data, prices & FX, sync &
    backups, advanced (recovery key, migration), appearance, about. */
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Button, Navbar } from "konsta/vue";
import type { AccountRecord } from "@core/db/records";
import { db, getMeta } from "@core/db/schema";
import {
  PROXY_META_KEY,
  effectiveProxyUrl,
  normalizeProxyUrl,
  runtimeProxyDisabled,
  saveRuntimeProxyDisabled,
  saveRuntimeProxyUrl,
} from "@/quotes/proxy";
import { BALANCES_TEMPLATE_CSV, balancesExportFilename, buildBalancesCsv, parseBalancesCsv } from "@core/domain/balancesCsv";
import type { BalanceExportRow } from "@core/domain/balancesCsv";
import {
  encryptSnapshot,
  exportKey,
  importKey,
  storedKeyFingerprint,
} from "@core/crypto/snapshotCrypto";
import { APP_VERSION, buildSnapshotPayload, runBackup, snapshotAad } from "@core/sync/backup";
import { isAutoBackupEnabled, setAutoBackupEnabled } from "@core/sync/autoBackup";
import { KeyMismatchError, restoreSpecific } from "@core/sync/restore";
import { clearSession, isSignedIn, startSignIn } from "@core/drive/auth";
import { deleteFile, listSnapshots, snapshotFileName } from "@core/drive/api";
import type { SnapshotMeta } from "@core/drive/api";
import { migrateFromBackend } from "@core/migration/seed";
import { useDataStore } from "@/stores/data";
import { usePricesStore } from "@/stores/prices";
import { useSyncStore } from "@/stores/sync";
import { useUiStore, type ThemeMode } from "@/stores/ui";
import type { Locale } from "@/i18n";
import { newId, nowIso } from "@/utils/time";
import { todayIso } from "@/utils/dates";
import { isValidDecimal } from "@/utils/decimal";
import { downloadFile } from "@/utils/download";
import { inputClass, selectClass } from "@/utils/inputStyles";
import BottomSheet from "@/components/BottomSheet.vue";
import FilterChip from "@/components/FilterChip.vue";
import SegmentedControl from "@/components/SegmentedControl.vue";
import SettingIcon from "@/components/SettingIcon.vue";
import { groupSnapshotsByDay, diffSnapshotCounts } from "@/utils/snapshotHistory";

const { t } = useI18n();
const data = useDataStore();
const prices = usePricesStore();
const sync = useSyncStore();
const ui = useUiStore();

const themeOptions = computed<Array<{ value: ThemeMode; label: string }>>(() => [
  { value: "system", label: t("settings.themeSystem") },
  { value: "light", label: t("settings.themeLight") },
  { value: "dark", label: t("settings.themeDark") },
]);

const localeOptions = computed<Array<{ value: Locale; label: string }>>(() => [
  { value: "ru", label: "Русский" },
  { value: "en", label: "English" },
]);

const widthOptions = computed<Array<{ value: "fixed" | "full"; label: string }>>(() => [
  { value: "fixed", label: t("settings.contentWidthFixed") },
  { value: "full", label: t("settings.contentWidthFull") },
]);

// --- accounts ------------------------------------------------------------------
const accountSheetOpen = ref(false);
const accountEdit = ref<AccountRecord | null>(null);
const ACCOUNT_CURRENCIES = ["RUB", "USD", "EUR", "PLN", "BYN"] as const;
const accountForm = ref({ name: "", kind: "broker", currency: "RUB", note: "", commission_pct: "", tax_pct: "" });
const accountFileInput = ref<HTMLInputElement | null>(null);
const accountFileAccountId = ref<string | null>(null);
const balancesMsg = ref<string | null>(null);
/** Account sheet write state: in-flight guard + surfaced Dexie failures. */
const accountBusy = ref(false);
const accountError = ref<string | null>(null);

const ACCOUNT_KINDS = ["broker", "bank", "cash", "crypto", "steam", "receivable", "payable", "other"] as const;

function openAccountCreate(): void {
  accountEdit.value = null;
  accountError.value = null;
  accountForm.value = { name: "", kind: "broker", currency: "RUB", note: "", commission_pct: "", tax_pct: "" };
  accountSheetOpen.value = true;
}

function openAccountEdit(acc: AccountRecord): void {
  accountEdit.value = acc;
  accountError.value = null;
  accountForm.value = {
    name: acc.name,
    kind: acc.kind,
    currency: acc.currency,
    note: acc.note ?? "",
    commission_pct: acc.commission_pct ?? "",
    tax_pct: acc.tax_pct ?? "",
  };
  accountSheetOpen.value = true;
}

async function saveAccount(): Promise<void> {
  if (accountBusy.value) return;
  const name = accountForm.value.name.trim();
  if (!name) return;
  accountBusy.value = true;
  accountError.value = null;
  try {
    const now = nowIso();
    if (accountEdit.value) {
      await data.upsertAccount({
        ...accountEdit.value,
        name,
        kind: accountForm.value.kind as AccountRecord["kind"],
        currency: accountForm.value.currency.trim().toUpperCase() || "RUB",
        note: accountForm.value.note.trim() || null,
        commission_pct: accountForm.value.commission_pct.trim() || null,
        tax_pct: accountForm.value.tax_pct.trim() || null,
        local_updated_at: now,
      });
    } else {
      await data.createAccount({
        name,
        kind: accountForm.value.kind as AccountRecord["kind"],
        currency: accountForm.value.currency.trim().toUpperCase() || "RUB",
        note: accountForm.value.note.trim() || null,
        commission_pct: accountForm.value.commission_pct.trim() || null,
        tax_pct: accountForm.value.tax_pct.trim() || null,
      });
    }
    accountSheetOpen.value = false;
  } catch (err) {
    accountError.value = t("ops.saveFailed", {
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    accountBusy.value = false;
  }
}

async function deleteAccount(): Promise<void> {
  if (!accountEdit.value || accountBusy.value) return;
  if (!window.confirm(t("settings.deleteAccountConfirm"))) return;
  accountBusy.value = true;
  accountError.value = null;
  try {
    await data.deleteAccount(accountEdit.value.id);
    accountSheetOpen.value = false;
  } catch (err) {
    accountError.value = t("ops.saveFailed", {
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    accountBusy.value = false;
  }
}

function importBalancesFor(accountId: string): void {
  accountFileAccountId.value = accountId;
  accountFileInput.value?.click();
}

async function onBalancesFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const accountId = accountFileAccountId.value;
  input.value = "";
  if (!file || !accountId) return;
  try {
    const text = await file.text();
    const result = parseBalancesCsv(text);
    if (!result.ok) {
      balancesMsg.value = result.error;
      return;
    }
    const now = nowIso();
    const existingByDate = new Map(
      data.balanceSnapshots.filter((s) => s.account_id === accountId).map((s) => [s.date, s.id]),
    );
    const recs = result.rows.map((row) => ({
      id: existingByDate.get(row.date) ?? newId(),
      account_id: accountId,
      date: row.date,
      amount: row.amount,
      local_updated_at: now,
    }));
    await data.upsertBalanceSnapshots(recs);
    balancesMsg.value = t("settings.balancesImported", { count: recs.length });
  } catch (err) {
    balancesMsg.value = err instanceof Error ? err.message : String(err);
  }
}

function exportBalances(): void {
  const accountById = new Map(data.accounts.map((a) => [a.id, a]));
  const rows: BalanceExportRow[] = data.balanceSnapshots
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((snap) => {
      const acc = accountById.get(snap.account_id);
      const parent = acc?.parent_id ? accountById.get(acc.parent_id) : null;
      return {
        date: snap.date,
        amount: snap.amount,
        account_name: acc?.name ?? null,
        parent_name: parent?.name ?? null,
        currency: acc?.currency ?? "RUB",
        kind: acc?.kind ?? "other",
        note: acc?.note ?? null,
      };
    });
  if (rows.length === 0) {
    balancesMsg.value = t("settings.noBalances");
    return;
  }
  downloadFile(balancesExportFilename(null), buildBalancesCsv(rows), "text/csv");
}

function downloadBalanceTemplate(): void {
  downloadFile("balances-template.csv", BALANCES_TEMPLATE_CSV, "text/csv");
}

// --- prices & fx ----------------------------------------------------------------
const fxInputs = ref<Record<string, { date: string; rate: string }>>({});
const fxError = ref<string | null>(null);

async function saveManualRate(currency: string): Promise<void> {
  const entry = fxInputs.value[currency];
  // Junk rates would throw during every capital read (fx.ts parses strictly).
  if (!entry?.rate?.trim() || !isValidDecimal(entry.rate)) return;
  fxError.value = null;
  try {
    await prices.setManualFxRate(currency, entry.date || todayIso(), entry.rate.trim());
    entry.rate = "";
  } catch (err) {
    fxError.value = err instanceof Error ? err.message : String(err);
  }
}

// --- sync & backup ---------------------------------------------------------------
const busy = ref(false);
const syncMsg = ref<string | null>(null);
const syncError = ref<string | null>(null);
const autoBackup = ref(false);
const snapshots = ref<SnapshotMeta[] | null>(null);
const signedIn = ref(isSignedIn());

/** Backup health dot on the «Last backup» row: green when a copy is ≤ 24 h old
 * and nothing failed, amber when stale/failed/never, gray when Drive is off.
 * shortcut: Date.now() is not reactive, so a tab left open past 24 h keeps the
 * old dot until the next refresh — add a minute timer if that ever matters. */
const BACKUP_FRESH_MS = 24 * 60 * 60 * 1000;
const backupHealth = computed<"on" | "warn" | "off">(() => {
  if (!signedIn.value) return "off";
  if (sync.backupError || !sync.lastBackupAt) return "warn";
  const age = Date.now() - Date.parse(sync.lastBackupAt);
  return Number.isFinite(age) && age <= BACKUP_FRESH_MS ? "on" : "warn";
});
const backupHealthLabel = computed(() =>
  t(
    backupHealth.value === "off"
      ? "settings.disconnected"
      : backupHealth.value === "warn"
        ? "settings.backupWarn"
        : "settings.backupHealthy",
  ),
);
/** Drive snapshot history stays collapsed until the user asks for it. */
const historyOpen = ref(false);
/** Advanced tools (recovery key, legacy migration) stay collapsed by default. */
const advancedOpen = ref(false);

// --- runtime quote proxy URL (Advanced) ---------------------------------------
const proxyUrlInput = ref("");
const proxyUrlBusy = ref(false);
const proxyUrlMsg = ref<string | null>(null);
const proxyUrlError = ref<string | null>(null);
const proxyToggleError = ref<string | null>(null);

/** Effective base for the status line: runtime override, else build-time env. */
const effectiveProxyBase = computed(() => effectiveProxyUrl());

async function loadProxyUrlSetting(): Promise<void> {
  try {
    proxyUrlInput.value = (await getMeta(PROXY_META_KEY)) ?? "";
  } catch {
    proxyUrlInput.value = "";
  }
}

async function saveProxyUrl(): Promise<void> {
  if (proxyUrlBusy.value) return;
  const raw = proxyUrlInput.value.trim();
  // Non-empty invalid input is surfaced — silently falling back to direct
  // fetches would look like a saved proxy that still fails.
  if (raw !== "" && normalizeProxyUrl(raw, PROXY_META_KEY) === "") {
    proxyUrlError.value = t("settings.proxyUrlInvalid");
    proxyUrlMsg.value = null;
    return;
  }
  proxyUrlBusy.value = true;
  proxyUrlError.value = null;
  proxyUrlMsg.value = null;
  try {
    proxyUrlInput.value = await saveRuntimeProxyUrl(raw);
    proxyUrlMsg.value = t("settings.proxyUrlSaved");
  } catch (err) {
    proxyUrlError.value = err instanceof Error ? err.message : String(err);
  } finally {
    proxyUrlBusy.value = false;
  }
}

/** Disable switch (Settings → Advanced): flips the runtime flag; the ref only
 * moves after a successful meta write, so a failed persist leaves the UI honest. */
async function toggleProxyDisabled(): Promise<void> {
  proxyToggleError.value = null;
  try {
    await saveRuntimeProxyDisabled(!runtimeProxyDisabled.value);
  } catch (err) {
    proxyToggleError.value = err instanceof Error ? err.message : String(err);
  }
}

/** Demo dataset (dev-only aid, import.meta.env.DEV): id-scoped load/clear, real rows untouched. The loader is a dynamic import so production builds never fetch it. */
const IS_DEV = import.meta.env.DEV;
const testDataBusy = ref(false);
const testDataMsg = ref<string | null>(null);
const testDataError = ref<string | null>(null);

async function runTestDataAction(action: () => Promise<void>, doneMsg: string): Promise<void> {
  testDataBusy.value = true;
  testDataMsg.value = null;
  testDataError.value = null;
  try {
    await action();
    await data.loadAll();
    testDataMsg.value = doneMsg;
  } catch (err) {
    testDataError.value = err instanceof Error ? err.message : String(err);
  } finally {
    testDataBusy.value = false;
  }
}

async function loadTestDataAction(): Promise<void> {
  if (!IS_DEV) return;
  const { loadTestData } = await import("@/demo/testData");
  return runTestDataAction(loadTestData, t("settings.testDataLoaded"));
}

async function clearTestDataAction(): Promise<void> {
  if (!IS_DEV) return;
  if (!window.confirm(t("settings.clearTestDataConfirm"))) return;
  const { clearTestData } = await import("@/demo/testData");
  return runTestDataAction(clearTestData, t("settings.testDataCleared"));
}

async function toggleHistory(): Promise<void> {
  historyOpen.value = !historyOpen.value;
  if (historyOpen.value && snapshots.value === null) await refreshSnapshots();
}

onMounted(async () => {
  autoBackup.value = await isAutoBackupEnabled();
  void sync.refresh();
  void loadProxyUrlSetting();
});

async function onAutoBackupTap(): Promise<void> {
  const enabled = !autoBackup.value;
  setAutoBackupEnabled(enabled);
  autoBackup.value = enabled;
}

async function backupNow(): Promise<void> {
  busy.value = true;
  syncError.value = null;
  try {
    const result = await runBackup();
    syncMsg.value = t("settings.backupDone", { name: result.meta.name });
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
    // Refresh outcome meta either way: clears the global banner on success,
    // updates its message on failure.
    await sync.refresh();
  }
}

async function refreshSnapshots(): Promise<void> {
  syncError.value = null;
  try {
    snapshots.value = await listSnapshots();
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : String(err);
  }
}

// --- backup size statistics ---------------------------------------------------
/** Total copies + combined stored size for the history summary line. */
const snapshotStats = computed(() => {
  const list = snapshots.value ?? [];
  return { count: list.length, bytes: list.reduce((sum, m) => sum + (m.size ?? 0), 0) };
});

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${t("settings.unitBytes")}`;
  const units = [
    t("settings.unitBytes"),
    t("settings.unitKb"),
    t("settings.unitMb"),
    t("settings.unitGb"),
  ];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** i;
  const num = new Intl.NumberFormat(ui.localeTag, { maximumFractionDigits: 1 }).format(
    i === 0 ? bytes : value,
  );
  return `${num} ${units[i]}`;
}

const snapshotGroups = computed(() =>
  snapshots.value ? groupSnapshotsByDay(snapshots.value) : [],
);

/** Copy whose detail sheet is open (null = closed). */
const snapshotDetailsMeta = ref<SnapshotMeta | null>(null);

const DIFF_LABEL_KEYS: Record<string, string> = {
  accounts: "settings.snapColAccounts",
  instruments: "settings.snapColInstruments",
  operations: "settings.snapColOperations",
  import_batches: "settings.snapColImportBatches",
  balance_snapshots: "settings.snapColBalanceSnapshots",
  goals: "settings.snapColGoals",
};

/** Per-collection counts of the open copy vs the current local DB. */
const detailRows = computed(() => {
  const meta = snapshotDetailsMeta.value;
  if (!meta) return [];
  return diffSnapshotCounts(meta.counts, {
    accounts: data.accounts.length,
    instruments: data.instruments.length,
    operations: data.operations.length,
    import_batches: data.importBatches.length,
    balance_snapshots: data.balanceSnapshots.length,
    goals: data.goals.length,
  })
    // v1 copies carry no goals count — omit the row rather than imply that
    // restoring one would wipe local goals (it would not; restore is gated).
    .filter((row) => row.key !== "goals" || meta.counts.goals !== undefined)
    .map((row) => ({ ...row, label: t(DIFF_LABEL_KEYS[row.key]) }));
});

function formatDay(day: string): string {
  // Build a LOCAL midnight date — parsing "YYYY-MM-DD" as UTC would shift the
  // header a day for users west of UTC.
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(ui.localeTag, {
    day: "numeric",
    month: "2-digit",
    year: "2-digit",
  }).format(new Date(y, m - 1, d));
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso; // never throw at render time
  return new Intl.DateTimeFormat(ui.localeTag, { dateStyle: "medium", timeStyle: "short" }).format(d);
}

async function restoreSnapshot(meta: SnapshotMeta): Promise<void> {
  if (!window.confirm(t("settings.restoreConfirm", { name: meta.name }))) return;
  busy.value = true;
  syncError.value = null;
  try {
    const result = await restoreSpecific(meta);
    // restoreSpecific wrote to Dexie behind the in-memory store's back —
    // reload it so every page shows the restored data without a manual
    // refresh (same contract BootGate applies after a boot-time restore).
    await data.loadAll();
    syncMsg.value = t("settings.restoreDone", {
      name: result.meta.name,
      operations: result.counts.operations ?? 0,
    });
  } catch (err) {
    syncError.value =
      err instanceof KeyMismatchError ? t("boot.keyRequiredMessage") : err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function deleteSnapshot(meta: SnapshotMeta): Promise<void> {
  if (!window.confirm(t("settings.deleteSnapshotConfirm", { name: meta.name }))) return;
  try {
    await deleteFile(meta.fileId);
    await refreshSnapshots();
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : String(err);
  }
}

async function exportLocalEnc(): Promise<void> {
  busy.value = true;
  syncError.value = null;
  try {
    const payload = await buildSnapshotPayload();
    const plaintext = JSON.stringify(payload);
    const name = snapshotFileName();
    const blob = await encryptSnapshot(plaintext, snapshotAad(name, payload.updated_at));
    downloadFile(name, JSON.stringify(blob), "application/json");
    syncMsg.value = t("settings.localExportDone", { name });
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

function exportRecoveryKey(): void {
  downloadFile("capital-recovery-key.txt", `${exportKey()}\n`);
}

const keyFileInput = ref<HTMLInputElement | null>(null);

function pickKeyFile(): void {
  keyFileInput.value?.click();
}

async function onKeyFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    await importKey((await file.text()).trim());
    syncMsg.value = t("settings.keyImported");
  } catch (err) {
    syncError.value = err instanceof Error ? err.message : String(err);
  }
}

// --- migration --------------------------------------------------------------------
const MIGRATION_URL_KEY = "capital.migration.baseUrl";
const MIGRATION_API_KEY = "capital.migration.apiKey";
const migrationUrl = ref(localStorage.getItem(MIGRATION_URL_KEY) ?? "");
const migrationApiKey = ref(localStorage.getItem(MIGRATION_API_KEY) ?? "");
const migrationMsg = ref<string | null>(null);
const migrationError = ref<string | null>(null);
const migrating = ref(false);

async function runMigration(): Promise<void> {
  migrating.value = true;
  migrationError.value = null;
  try {
    localStorage.setItem(MIGRATION_URL_KEY, migrationUrl.value.trim());
    if (migrationApiKey.value.trim()) localStorage.setItem(MIGRATION_API_KEY, migrationApiKey.value.trim());
    const result = await migrateFromBackend({
      baseUrl: migrationUrl.value.trim(),
      apiKey: migrationApiKey.value.trim() || null,
    });
    migrationMsg.value = t("settings.migrateDone", { operations: result.counts.operations ?? 0 });
  } catch (err) {
    migrationError.value = err instanceof Error ? err.message : String(err);
  } finally {
    migrating.value = false;
  }
}

// --- drive connect -----------------------------------------------------------------
function signOut(): void {
  clearSession();
  signedIn.value = false;
  // Stale failure meta must not resurface as a banner on the next sign-in.
  void db.meta.delete("lastBackupErrorAt");
  void db.meta.delete("lastBackupError");
  void sync.refresh();
}
</script>

<template>
  <div class="settings-root">
    <Navbar :title="t('tabs.settings')" />

    <main class="stagger-in px-4 pb-10 pt-3">
      <!-- ============ DATA ============ -->
      <section class="settings-section">
        <h2 class="settings-section-title">{{ t("settings.sectionData") }}</h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div
              v-for="acc in data.accounts"
              :key="acc.id"
              class="settings-row cursor-pointer"
              role="button"
              tabindex="0"
              @click="openAccountEdit(acc)"
              @keydown.enter="openAccountEdit(acc)"
            >
              <SettingIcon name="wallet" tone="blue" />
              <div class="min-w-0 flex-1">
                <div class="settings-row-title truncate">{{ acc.name }}</div>
                <div class="settings-row-sub">{{ t(`kinds.${acc.kind}`, acc.kind) }} · {{ acc.currency }}</div>
              </div>
              <svg class="settings-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </div>
            <button type="button" class="settings-row settings-row-action" @click="openAccountCreate">
              <SettingIcon name="plus" tone="green" />
              <span class="settings-row-title">{{ t("settings.addAccount") }}</span>
            </button>
          </div>
        </div>

        <div class="card mt-3 overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <button type="button" class="settings-row settings-row-action" @click="exportBalances">
              <SettingIcon name="download" tone="blue" />
              <span class="settings-row-title">{{ t("settings.exportBalances") }}</span>
            </button>
            <button type="button" class="settings-row settings-row-action" @click="downloadBalanceTemplate">
              <SettingIcon name="file" tone="gray" />
              <span class="settings-row-title">{{ t("settings.balancesTemplate") }}</span>
            </button>
          </div>
        </div>
        <p v-if="balancesMsg" class="settings-msg">{{ balancesMsg }}</p>
        <input ref="accountFileInput" type="file" accept=".csv,text/csv" class="hidden" @change="onBalancesFile" />
      </section>

      <!-- ============ PRICES & FX ============ -->
      <section class="settings-section">
        <h2 class="settings-section-title">{{ t("settings.sectionPrices") }}</h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div class="settings-row">
              <SettingIcon name="banknote" tone="indigo" />
              <div class="min-w-0 flex-1">
                <div class="settings-row-title">{{ t("settings.syncCbrTitle") }}</div>
                <div class="settings-row-sub">{{ t("settings.syncCbrHint") }}</div>
              </div>
              <button
                type="button"
                class="icon-btn icon-btn-blue"
                :disabled="prices.cbrStatus === 'running'"
                :aria-label="t('settings.syncCbr')"
                @click="prices.syncCbrRates()"
              >
                <svg
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
                  :class="{ 'animate-spin': prices.cbrStatus === 'running' }"
                >
                  <polyline points="23 4 23 10 17 10" />
                  <polyline points="1 20 1 14 7 14" />
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.65 4.36A9 9 0 0 0 20.49 15" />
                </svg>
              </button>
            </div>
            <div v-if="prices.cbrResult" class="px-4 pb-3">
              <p
                v-if="prices.cbrResult.errors.length === 0 && prices.cbrResult.synced > 0"
                class="text-xs text-emerald-600 dark:text-emerald-400"
              >
                {{ t("settings.syncCbrDone", { date: prices.cbrResult.date, count: prices.cbrResult.synced }) }}
              </p>
              <p v-else-if="prices.cbrResult.errors.length === 0" class="text-xs text-gray-500 dark:text-gray-400">
                {{ t("settings.syncCbrEmpty") }}
              </p>
              <p v-else class="text-xs text-red-600 dark:text-red-400">{{ prices.cbrResult.errors.join("; ") }}</p>
            </div>
            <div v-if="prices.currenciesNeedingRate.length === 0" class="settings-row">
              <SettingIcon name="check" tone="green" />
              <span class="settings-row-title text-gray-500 dark:text-gray-400">
                {{ t("settings.noMissingRates") }}
              </span>
            </div>
            <div
              v-for="currency in prices.currenciesNeedingRate"
              :key="currency"
              class="settings-row settings-row-wrap"
            >
              <SettingIcon name="percent" tone="amber" />
              <span class="w-10 shrink-0 text-sm font-semibold text-gray-900 dark:text-gray-100">{{ currency }}</span>
              <input
                :value="fxInputs[currency]?.rate ?? ''"
                type="text"
                inputmode="decimal"
                :placeholder="t('settings.ratePlaceholder')"
                :class="inputClass"
                class="min-w-0 flex-1"
                @input="
                  (fxInputs[currency] ??= { date: ui.asOf, rate: '' }).rate =
                    ($event.target as HTMLInputElement).value
                "
              />
              <Button
                small
                filled
                rounded
                inline
                shrink-0
                :disabled="!isValidDecimal(fxInputs[currency]?.rate ?? '')"
                @click="saveManualRate(currency)"
              >
                {{ t("common.save") }}
              </Button>
            </div>
            <p v-if="fxError" class="px-4 pb-3 text-xs text-red-600 dark:text-red-400">
              {{ t("ops.saveFailed", { message: fxError }) }}
            </p>
          </div>
        </div>

        <ul
          v-if="prices.manualFxRates.length > 0"
          class="card mt-3 overflow-hidden divide-y divide-gray-100 dark:divide-gray-800"
        >
          <li
            v-for="rate in prices.manualFxRates"
            :key="rate.id"
            class="flex items-center justify-between gap-2 px-4 py-2.5"
          >
            <span class="min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">
              {{ rate.currency }} · {{ rate.date }} · {{ rate.rub_per_unit }} ₽
            </span>
            <Button small outline rounded color="red" shrink-0 @click="prices.deleteFxRate(rate.id)">
              {{ t("common.delete") }}
            </Button>
          </li>
        </ul>
      </section>

      <!-- ============ SYNC & BACKUP ============ -->
      <section class="settings-section">
        <h2 class="settings-section-title">{{ t("settings.sectionSync") }}</h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div class="settings-row">
              <SettingIcon name="cloud" :tone="signedIn ? 'blue' : 'gray'" />
              <div class="min-w-0 flex-1">
                <div class="settings-row-title">{{ t("settings.drive") }}</div>
                <div class="settings-row-sub flex items-center gap-1.5">
                  <span class="status-dot" :class="signedIn ? 'status-dot-on' : 'status-dot-off'"></span>
                  {{ signedIn ? t("settings.connected") : t("settings.disconnected") }}
                </div>
              </div>
              <button
                v-if="!signedIn"
                type="button"
                class="icon-btn icon-btn-blue"
                :aria-label="t('settings.signIn')"
                @click="() => void startSignIn()"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                  <polyline points="10 17 15 12 10 7" />
                  <line x1="15" y1="12" x2="3" y2="12" />
                </svg>
              </button>
              <button v-else type="button" class="icon-btn icon-btn-gray" :aria-label="t('settings.signOut')" @click="signOut">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </button>
            </div>
            <div class="settings-row">
              <SettingIcon name="clock" tone="gray" />
              <div class="min-w-0 flex-1">
                <div class="settings-row-title">{{ t("settings.lastBackup") }}</div>
                <div class="settings-row-sub flex items-center gap-1.5">
                  <span
                    class="status-dot"
                    :class="`status-dot-${backupHealth}`"
                    role="img"
                    :title="backupHealthLabel"
                    :aria-label="backupHealthLabel"
                  ></span>
                  {{ sync.lastBackupAt ? formatDateTime(sync.lastBackupAt) : t("settings.lastBackupNever") }}
                </div>
              </div>
            </div>
            <button type="button" class="settings-row settings-row-action" :disabled="busy" @click="backupNow">
              <SettingIcon name="cloudDown" tone="teal" />
              <span class="settings-row-title">{{ t("settings.createBackup") }}</span>
            </button>
            <button
              type="button"
              class="settings-row settings-row-action"
              role="switch"
              :aria-checked="autoBackup"
              @click="onAutoBackupTap"
            >
              <SettingIcon name="repeat" tone="purple" />
              <span class="min-w-0 flex-1">
                <span class="settings-row-title block">{{ t("settings.autoBackup") }}</span>
                <span class="settings-row-sub block">{{ t("settings.autoBackupHint") }}</span>
              </span>
              <span class="ios-switch" :class="{ 'ios-switch-on': autoBackup }" aria-hidden="true">
                <span class="ios-switch-knob"></span>
              </span>
            </button>
            <button type="button" class="settings-row settings-row-action" :disabled="busy" @click="exportLocalEnc">
              <SettingIcon name="file" tone="indigo" />
              <span class="settings-row-title">{{ t("settings.exportLocal") }}</span>
            </button>
            <button type="button" class="settings-row settings-row-action" @click="toggleHistory">
              <SettingIcon name="clock" tone="amber" />
              <span class="settings-row-title flex-1">
                {{ historyOpen ? t("settings.hideSnapshots") : t("settings.refreshSnapshots") }}
              </span>
              <svg
                class="settings-chevron"
                :class="{ 'rotate-90': historyOpen }"
                viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
            <div
              v-if="historyOpen && snapshots && snapshots.length > 0"
              class="border-t border-gray-100 px-4 py-2 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400"
            >
              {{ t("settings.snapshotsSummary", { count: snapshotStats.count, size: formatBytes(snapshotStats.bytes) }) }}
            </div>
            <template v-if="historyOpen && snapshotGroups.length > 0">
              <div v-for="group in snapshotGroups" :key="group.day">
                <div
                  class="border-t border-gray-100 px-4 py-1.5 text-xs font-semibold text-gray-600 dark:border-gray-800 dark:text-gray-300"
                >
                  {{ formatDay(group.day) }} —
                  {{ t("settings.snapshotsGroupSummary", { count: group.metas.length, size: formatBytes(group.bytes) }) }}
                </div>
                <ul>
                  <li
                    v-for="meta in group.metas"
                    :key="meta.fileId"
                    class="flex items-center justify-between gap-2 border-t border-gray-100 px-4 py-2.5 transition-colors duration-150 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-white/[0.04]"
                  >
                    <!-- Tapping the row opens the detail sheet (date/size/diff vs current). -->
                    <button
                      type="button"
                      class="min-w-0 flex-1 text-left"
                      :aria-label="`${meta.name} — ${t('settings.snapshotDetails')}`"
                      @click="snapshotDetailsMeta = meta"
                    >
                      <span class="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">{{ meta.name }}</span>
                      <span class="block text-xs text-gray-500 dark:text-gray-400">
                        {{ formatBytes(meta.size ?? 0) }} · {{ meta.counts.operations ?? 0 }} ops
                      </span>
                    </button>
                    <div class="flex shrink-0 gap-1.5">
                      <Button small outline rounded @click="restoreSnapshot(meta)">
                        {{ t("settings.restoreSnapshot") }}
                      </Button>
                      <Button small outline rounded color="red" @click="deleteSnapshot(meta)">
                        {{ t("common.delete") }}
                      </Button>
                    </div>
                  </li>
                </ul>
              </div>
            </template>
          </div>
        </div>

        <p v-if="syncMsg" class="settings-banner settings-banner-ok">{{ syncMsg }}</p>
        <p v-if="syncError" class="settings-banner settings-banner-err">{{ syncError }}</p>
      </section>

      <!-- ============ ADVANCED (collapsed by default) ============ -->
      <section class="settings-section">
        <div class="card overflow-hidden">
          <button type="button" class="settings-row settings-row-action" @click="advancedOpen = !advancedOpen">
            <SettingIcon name="shield" tone="gray" />
            <span class="settings-row-title flex-1">{{ t("settings.sectionAdvanced") }}</span>
            <svg
              class="settings-chevron"
              :class="{ 'rotate-90': advancedOpen }"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
          <div v-if="advancedOpen" class="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
            <div class="px-4 py-3">
              <div class="flex items-start gap-3">
                <SettingIcon name="globe" tone="gray" />
                <div class="min-w-0 flex-1 space-y-2">
                  <div>
                    <div class="settings-row-title">{{ t("settings.proxyUrlTitle") }}</div>
                    <div class="settings-row-sub mt-0.5">{{ t("settings.proxyUrlHint") }}</div>
                  </div>
                  <div class="text-xs text-gray-400">
                    {{ runtimeProxyDisabled
                      ? t("settings.proxyDisabledActive")
                      : effectiveProxyBase !== ""
                        ? t("settings.proxyUrlActive", { url: effectiveProxyBase })
                        : t("settings.proxyUrlDirect") }}
                  </div>
                  <input
                    v-model="proxyUrlInput"
                    type="text"
                    inputmode="url"
                    autocapitalize="off"
                    autocomplete="off"
                    spellcheck="false"
                    :placeholder="t('settings.proxyUrlPlaceholder')"
                    :class="inputClass"
                  />
                  <Button small filled rounded :disabled="proxyUrlBusy" @click="saveProxyUrl">
                    {{ t("common.save") }}
                  </Button>
                  <p v-if="proxyUrlMsg" class="text-xs text-emerald-600 dark:text-emerald-400">{{ proxyUrlMsg }}</p>
                  <p v-if="proxyUrlError" class="text-xs text-red-600 dark:text-red-400">{{ proxyUrlError }}</p>
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-1 text-left"
                    role="switch"
                    :aria-checked="runtimeProxyDisabled"
                    @click="toggleProxyDisabled"
                  >
                    <span class="min-w-0">
                      <span class="settings-row-title block">{{ t("settings.proxyDisabled") }}</span>
                      <span class="settings-row-sub block">{{ t("settings.proxyDisabledHint") }}</span>
                    </span>
                    <span class="ios-switch shrink-0" :class="{ 'ios-switch-on': runtimeProxyDisabled }" aria-hidden="true">
                      <span class="ios-switch-knob"></span>
                    </span>
                  </button>
                  <p v-if="proxyToggleError" class="text-xs text-red-600 dark:text-red-400">{{ proxyToggleError }}</p>
                </div>
              </div>
            </div>
            <div class="px-4 py-3">
              <div class="flex items-start gap-3">
                <SettingIcon name="lock" tone="amber" />
                <div class="min-w-0 flex-1">
                  <div class="settings-row-title">{{ t("settings.recoveryKey") }}</div>
                  <div class="settings-row-sub mt-0.5">{{ t("settings.recoveryKeyHint") }}</div>
                  <div v-if="storedKeyFingerprint()" class="mt-1 text-xs tabular-nums text-gray-400">
                    {{ storedKeyFingerprint() }}
                  </div>
                  <div class="mt-2 flex gap-2">
                    <Button small outline rounded class="flex-1" @click="exportRecoveryKey">
                      {{ t("settings.exportKey") }}
                    </Button>
                    <Button small outline rounded class="flex-1" @click="pickKeyFile">
                      {{ t("settings.importKey") }}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
            <div class="px-4 py-3">
              <div class="flex items-start gap-3">
                <SettingIcon name="warning" tone="orange" />
                <div class="min-w-0 flex-1 space-y-2">
                  <div>
                    <div class="settings-row-title">{{ t("settings.migrateTitle") }}</div>
                    <div class="settings-row-sub mt-0.5">{{ t("settings.migrateWarning") }}</div>
                  </div>
                  <input v-model="migrationUrl" type="url" :placeholder="t('settings.backendUrl')" :class="inputClass" />
                  <input v-model="migrationApiKey" type="password" :placeholder="t('settings.apiKey')" :class="inputClass" />
                  <Button small filled rounded class="w-full" :disabled="migrating" @click="runMigration">
                    {{ t("settings.migrate") }}
                  </Button>
                  <p v-if="migrationMsg" class="text-xs text-emerald-600 dark:text-emerald-400">{{ migrationMsg }}</p>
                  <p v-if="migrationError" class="text-xs text-red-600 dark:text-red-400">{{ migrationError }}</p>
                </div>
              </div>
            </div>
            <div v-if="IS_DEV" class="px-4 py-3">
              <div class="flex items-start gap-3">
                <SettingIcon name="warning" tone="orange" />
                <div class="min-w-0 flex-1 space-y-2">
                  <div>
                    <div class="settings-row-title">{{ t("settings.testDataTitle") }}</div>
                    <div class="settings-row-sub mt-0.5">{{ t("settings.testDataHint") }}</div>
                  </div>
                  <div class="flex gap-2">
                    <Button small outline rounded class="flex-1" :disabled="testDataBusy" @click="loadTestDataAction">
                      {{ t("settings.loadTestData") }}
                    </Button>
                    <Button small outline rounded class="flex-1" :disabled="testDataBusy" @click="clearTestDataAction">
                      {{ t("settings.clearTestData") }}
                    </Button>
                  </div>
                  <p v-if="testDataMsg" class="text-xs text-emerald-600 dark:text-emerald-400">{{ testDataMsg }}</p>
                  <p v-if="testDataError" class="text-xs text-red-600 dark:text-red-400">{{ testDataError }}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
        <input ref="keyFileInput" type="file" accept=".txt,text/plain" class="hidden" @change="onKeyFile" />
      </section>

      <!-- ============ APPEARANCE ============ -->
      <section class="settings-section">
        <h2 class="settings-section-title">{{ t("settings.sectionAppearance") }}</h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div class="settings-row settings-row-wrap">
              <SettingIcon name="theme" tone="purple" />
              <span class="settings-row-title flex-1">{{ t("settings.theme") }}</span>
              <SegmentedControl
                class="shrink-0"
                :model-value="ui.themeMode"
                :options="themeOptions"
                @update:model-value="ui.setThemeMode($event)"
              />
            </div>
            <!-- Desktop-only: the 46rem column cap only exists ≥768px, so the
                 toggle is a no-op on mobile — hidden below the md breakpoint. -->
            <div class="hidden md:block">
              <div class="settings-row settings-row-wrap">
                <SettingIcon name="info" tone="indigo" />
                <span class="settings-row-title flex-1">{{ t("settings.contentWidth") }}</span>
                <SegmentedControl
                  class="shrink-0"
                  :model-value="ui.fullWidth ? 'full' : 'fixed'"
                  :options="widthOptions"
                  @update:model-value="ui.fullWidth = $event === 'full'"
                />
              </div>
            </div>
            <div class="settings-row settings-row-wrap">
              <SettingIcon name="globe" tone="blue" />
              <span class="settings-row-title flex-1">{{ t("settings.language") }}</span>
              <SegmentedControl
                class="shrink-0"
                :model-value="ui.locale"
                :options="localeOptions"
                @update:model-value="ui.setLocaleValue($event)"
              />
            </div>
            <div class="settings-row">
              <SettingIcon name="banknote" tone="green" />
              <span class="settings-row-title flex-1">{{ t("settings.displayCurrency") }}</span>
              <select
                :value="ui.displayCurrency"
                class="shrink-0"
                :class="selectClass"
                @change="ui.setDisplayCurrency(($event.target as HTMLSelectElement).value)"
              >
                <option v-for="c in ACCOUNT_CURRENCIES" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <button
              type="button"
              class="settings-row settings-row-action"
              role="switch"
              :aria-checked="ui.hideAmounts"
              @click="ui.hideAmounts = !ui.hideAmounts"
            >
              <SettingIcon name="lock" tone="gray" />
              <span class="min-w-0 flex-1">
                <span class="settings-row-title block">{{ t("settings.hideAmounts") }}</span>
                <span class="settings-row-sub block">{{ t("settings.hideAmountsHint") }}</span>
              </span>
              <span class="ios-switch" :class="{ 'ios-switch-on': ui.hideAmounts }" aria-hidden="true">
                <span class="ios-switch-knob"></span>
              </span>
            </button>
          </div>
        </div>
      </section>

      <!-- ============ ABOUT ============ -->
      <section class="settings-section">
        <h2 class="settings-section-title">{{ t("settings.sectionAbout") }}</h2>
        <div class="card overflow-hidden divide-y divide-gray-100 dark:divide-gray-800">
          <div class="settings-row">
            <SettingIcon name="info" tone="brand" />
            <span class="settings-row-title flex-1">{{ t("settings.version") }}</span>
            <span class="settings-row-value">v{{ APP_VERSION }}</span>
          </div>
        </div>
      </section>
    </main>

    <!-- Account create/edit sheet -->
    <BottomSheet
      :opened="accountSheetOpen"
      :title="accountEdit ? t('settings.editAccount') : t('settings.addAccount')"
      @close="accountSheetOpen = false"
    >
      <div class="flex flex-col gap-3 p-4">
        <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("settings.accountName") }}
            <input v-model="accountForm.name" type="text" :class="inputClass" />
          </label>
          <div class="flex flex-wrap gap-2">
            <FilterChip
              v-for="kind in ACCOUNT_KINDS"
              :key="kind"
              :active="accountForm.kind === kind"
              @click="accountForm.kind = kind"
            >
              {{ t(`kinds.${kind}`, kind) }}
            </FilterChip>
          </div>
          <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("settings.accountCurrency") }}
            <select v-model="accountForm.currency" :class="selectClass">
              <option v-for="c in ACCOUNT_CURRENCIES" :key="c" :value="c">{{ c }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("settings.accountNote") }}
            <input v-model="accountForm.note" type="text" :class="inputClass" />
          </label>
          <template v-if="accountForm.kind === 'broker'">
            <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
              {{ t("settings.accountCommissionPct") }}
              <input v-model="accountForm.commission_pct" type="text" inputmode="decimal" :class="inputClass" />
            </label>
            <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
              {{ t("settings.accountTaxPct") }}
              <input v-model="accountForm.tax_pct" type="text" inputmode="decimal" :class="inputClass" />
            </label>
          </template>
          <template v-if="accountEdit">
            <Button small outline rounded class="w-full" :disabled="accountBusy" @click="importBalancesFor(accountEdit.id)">
              {{ t("settings.importBalances") }}
            </Button>
            <Button v-if="!accountEdit.parent_id" color="red" filled rounded class="w-full" :disabled="accountBusy" @click="deleteAccount">
              {{ t("common.delete") }}
            </Button>
          </template>
          <p v-if="accountError" class="text-sm text-red-600 dark:text-red-400">
            {{ accountError }}
          </p>
          <div class="flex gap-2">
            <Button outline rounded class="flex-1" @click="accountSheetOpen = false">
              {{ t("common.cancel") }}
            </Button>
            <Button filled rounded class="flex-1" :disabled="accountBusy || !accountForm.name.trim()" @click="saveAccount">
              {{ t("common.save") }}
            </Button>
          </div>
      </div>
    </BottomSheet>

    <BottomSheet
      :opened="snapshotDetailsMeta !== null"
      :title="snapshotDetailsMeta?.name ?? ''"
      @close="snapshotDetailsMeta = null"
    >
      <div class="flex flex-col gap-3 p-4">
        <div class="flex items-center justify-between gap-2 text-sm">
          <span class="text-gray-500 dark:text-gray-400">{{ t("settings.snapshotCreated") }}</span>
          <span class="font-medium text-gray-900 dark:text-gray-100">
            {{ snapshotDetailsMeta ? formatDateTime(snapshotDetailsMeta.createdAt) : "" }}
          </span>
        </div>
        <div class="flex items-center justify-between gap-2 text-sm">
          <span class="text-gray-500 dark:text-gray-400">{{ t("settings.snapshotSize") }}</span>
          <span class="font-medium text-gray-900 dark:text-gray-100">
            {{ formatBytes(snapshotDetailsMeta?.size ?? 0) }}
          </span>
        </div>
        <div class="pt-1 text-xs font-semibold text-gray-600 dark:text-gray-300">
          {{ t("settings.snapshotDiffHeader") }}
        </div>
        <ul class="flex flex-col gap-1.5">
          <li
            v-for="row in detailRows"
            :key="row.key"
            class="flex items-center justify-between gap-2 text-sm"
          >
            <span class="text-gray-700 dark:text-gray-200">{{ row.label }}</span>
            <span class="flex items-center gap-2 tabular-nums">
              <span class="text-gray-500 dark:text-gray-400">{{ row.snapshot }} → {{ row.current }}</span>
              <span
                class="rounded px-1.5 py-0.5 text-xs font-semibold"
                :class="
                  row.delta > 0
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : row.delta < 0
                      ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                      : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'
                "
              >{{ row.delta > 0 ? `+${row.delta}` : row.delta }}</span>
            </span>
          </li>
        </ul>
      </div>
    </BottomSheet>
  </div>
</template>