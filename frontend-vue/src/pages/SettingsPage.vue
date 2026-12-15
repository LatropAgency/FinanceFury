<script setup lang="ts">
/** Tab 4 — Settings: data, prices & FX, sync & backup, appearance, about. */
import { onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Button, Navbar, Segmented, SegmentedButton, Sheet, Toggle } from "konsta/vue";
import type { AccountRecord } from "@core/db/records";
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
import { useUiStore } from "@/stores/ui";
import { newId, nowIso } from "@/utils/time";
import { todayIso } from "@/utils/dates";
import FilterChip from "@/components/FilterChip.vue";

const { t } = useI18n();
const data = useDataStore();
const prices = usePricesStore();
const ui = useUiStore();

const inputClass =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100";

function downloadFile(name: string, content: string, mime = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// --- accounts ------------------------------------------------------------------
const accountSheetOpen = ref(false);
const accountEdit = ref<AccountRecord | null>(null);
const ACCOUNT_CURRENCIES = ["RUB", "USD", "EUR", "PLN", "BYN"] as const;
const accountForm = ref({ name: "", kind: "broker", currency: "RUB", note: "" });
const accountFileInput = ref<HTMLInputElement | null>(null);
const accountFileAccountId = ref<string | null>(null);
const balancesMsg = ref<string | null>(null);

const ACCOUNT_KINDS = ["broker", "bank", "cash", "crypto", "steam", "receivable", "payable", "other"] as const;

function openAccountCreate(): void {
  accountEdit.value = null;
  accountForm.value = { name: "", kind: "broker", currency: "RUB", note: "" };
  accountSheetOpen.value = true;
}

function openAccountEdit(acc: AccountRecord): void {
  accountEdit.value = acc;
  accountForm.value = { name: acc.name, kind: acc.kind, currency: acc.currency, note: acc.note ?? "" };
  accountSheetOpen.value = true;
}

async function saveAccount(): Promise<void> {
  const name = accountForm.value.name.trim();
  if (!name) return;
  const now = nowIso();
  if (accountEdit.value) {
    await data.upsertAccount({
      ...accountEdit.value,
      name,
      kind: accountForm.value.kind as AccountRecord["kind"],
      currency: accountForm.value.currency.trim().toUpperCase() || "RUB",
      note: accountForm.value.note.trim() || null,
      local_updated_at: now,
    });
  } else {
    await data.createAccount({
      name,
      kind: accountForm.value.kind as AccountRecord["kind"],
      currency: accountForm.value.currency.trim().toUpperCase() || "RUB",
      note: accountForm.value.note.trim() || null,
    });
  }
  accountSheetOpen.value = false;
}

async function deleteAccount(): Promise<void> {
  if (!accountEdit.value) return;
  if (!window.confirm(t("settings.deleteAccountConfirm"))) return;
  await data.deleteAccount(accountEdit.value.id);
  accountSheetOpen.value = false;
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

async function saveManualRate(currency: string): Promise<void> {
  const entry = fxInputs.value[currency];
  if (!entry?.rate?.trim()) return;
  await prices.setManualFxRate(currency, entry.date || todayIso(), entry.rate.trim());
  entry.rate = "";
}

// --- sync & backup ---------------------------------------------------------------
const busy = ref(false);
const syncMsg = ref<string | null>(null);
const syncError = ref<string | null>(null);
const autoBackup = ref(false);
const snapshots = ref<SnapshotMeta[] | null>(null);
const signedIn = ref(isSignedIn());
/** Drive snapshot history stays collapsed until the user asks for it. */
const historyOpen = ref(false);

async function toggleHistory(): Promise<void> {
  historyOpen.value = !historyOpen.value;
  if (historyOpen.value && snapshots.value === null) await refreshSnapshots();
}

onMounted(async () => {
  autoBackup.value = await isAutoBackupEnabled();
});

async function onAutoBackupToggle(event: Event): Promise<void> {
  const enabled = (event.target as HTMLInputElement).checked;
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

async function restoreSnapshot(meta: SnapshotMeta): Promise<void> {
  if (!window.confirm(t("settings.restoreConfirm", { name: meta.name }))) return;
  busy.value = true;
  syncError.value = null;
  try {
    const result = await restoreSpecific(meta);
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
}
</script>

<template>
  <div>
    <Navbar :title="t('tabs.settings')" />

    <main class="stagger-in space-y-6 px-4 pb-8 pt-3">
      <!-- ============ DATA ============ -->
      <section>
        <h2 class="mb-2 px-1 text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
          {{ t("settings.sectionData") }}
        </h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div
              v-for="acc in data.accounts"
              :key="acc.id"
              class="cursor-pointer px-4 py-3"
              @click="openAccountEdit(acc)"
            >
              <div class="min-w-0">
                <div class="truncate text-sm text-gray-900 dark:text-gray-100">{{ acc.name }}</div>
                <div class="text-xs text-gray-500 dark:text-gray-400">
                  {{ t(`kinds.${acc.kind}`, acc.kind) }} · {{ acc.currency }}
                </div>
              </div>
            </div>
            <div class="px-4 py-3">
              <Button small filled rounded class="w-full" @click="openAccountCreate">
                {{ t("settings.addAccount") }}
              </Button>
            </div>
          </div>
        </div>

        <div class="mt-3 flex flex-wrap gap-2">
          <Button small outline rounded @click="exportBalances">
            {{ t("settings.exportBalances") }}
          </Button>
          <Button small outline rounded @click="downloadBalanceTemplate">
            {{ t("settings.balancesTemplate") }}
          </Button>
        </div>
        <p v-if="balancesMsg" class="mt-2 text-xs text-gray-500 dark:text-gray-400">{{ balancesMsg }}</p>
        <input ref="accountFileInput" type="file" accept=".csv,text/csv" class="hidden" @change="onBalancesFile" />
      </section>

      <!-- ============ PRICES & FX ============ -->
      <section>
        <h2 class="mb-2 px-1 text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
          {{ t("settings.sectionPrices") }}
        </h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div class="px-4 py-3">
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="truncate text-sm text-gray-900 dark:text-gray-100">{{ t("settings.syncCbrTitle") }}</div>
                  <div class="text-xs text-gray-500 dark:text-gray-400">{{ t("settings.syncCbrHint") }}</div>
                </div>
                <div class="shrink-0">
                  <Button
                    small outline rounded
                    :disabled="prices.cbrStatus === 'running'"
                    @click="prices.syncCbrRates()"
                  >
                    {{ t("settings.syncCbr") }}
                  </Button>
                </div>
              </div>
              <p
                v-if="prices.cbrResult && prices.cbrResult.errors.length === 0 && prices.cbrResult.synced > 0"
                class="mt-2 text-xs text-emerald-600 dark:text-emerald-400"
              >
                {{ t("settings.syncCbrDone", { date: prices.cbrResult.date, count: prices.cbrResult.synced }) }}
              </p>
              <p
                v-else-if="prices.cbrResult && prices.cbrResult.errors.length === 0"
                class="mt-2 text-xs text-gray-500 dark:text-gray-400"
              >
                {{ t("settings.syncCbrEmpty") }}
              </p>
              <p v-else-if="prices.cbrResult" class="mt-2 text-xs text-red-600 dark:text-red-400">
                {{ prices.cbrResult.errors.join("; ") }}
              </p>
            </div>
            <div v-if="prices.currenciesNeedingRate.length === 0" class="px-4 py-3">
              <span class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.noMissingRates") }}</span>
            </div>
            <div v-for="currency in prices.currenciesNeedingRate" :key="currency" class="px-4 py-3">
              <div class="flex w-full items-center gap-2">
                <span class="w-12 shrink-0 text-sm font-medium text-gray-900 dark:text-gray-100">{{ currency }}</span>
                <input
                  :value="fxInputs[currency]?.rate ?? ''"
                  type="text"
                  inputmode="decimal"
                  :placeholder="t('settings.ratePlaceholder')"
                  :class="inputClass"
                  @input="
                    (fxInputs[currency] ??= { date: ui.asOf, rate: '' }).rate =
                      ($event.target as HTMLInputElement).value
                  "
                />
                <Button small filled rounded @click="saveManualRate(currency)">
                  {{ t("common.save") }}
                </Button>
              </div>
            </div>
          </div>
        </div>

        <ul
          v-if="prices.manualFxRates.length > 0"
          class="card mt-3 overflow-hidden divide-y divide-gray-100 dark:divide-gray-800"
        >
          <li
            v-for="rate in prices.manualFxRates"
            :key="rate.id"
            class="flex items-center justify-between gap-2 px-4 py-2"
          >
            <span class="text-sm text-gray-900 dark:text-gray-100">
              {{ rate.currency }} · {{ rate.date }} · {{ rate.rub_per_unit }} ₽
            </span>
            <Button small outline rounded color="red" @click="prices.deleteFxRate(rate.id)">
              {{ t("common.delete") }}
            </Button>
          </li>
        </ul>
      </section>

      <!-- ============ SYNC & BACKUP ============ -->
      <section>
        <h2 class="mb-2 px-1 text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
          {{ t("settings.sectionSync") }}
        </h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div class="px-4 py-3">
              <div class="w-full">
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="truncate text-sm text-gray-900 dark:text-gray-100">{{ t("settings.drive") }}</div>
                    <div class="truncate text-xs text-gray-500 dark:text-gray-400">
                      {{ signedIn ? t("settings.connected") : t("settings.disconnected") }}
                    </div>
                  </div>
                  <div class="shrink-0">
                    <Button
                      v-if="!signedIn"
                      small filled rounded
                      @click="() => void startSignIn()"
                    >
                      {{ t("settings.signIn") }}
                    </Button>
                    <Button v-else small outline rounded @click="signOut">
                      {{ t("settings.signOut") }}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
            <div class="px-4 py-3">
              <div class="w-full space-y-2">
                <div class="flex items-center justify-between gap-3">
                  <span class="min-w-0 truncate text-sm text-gray-900 dark:text-gray-100">{{ t("settings.backupLabel") }}</span>
                  <div class="shrink-0">
                    <Button small filled rounded :disabled="busy" @click="backupNow">
                      {{ t("settings.createBackup") }}
                    </Button>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="text-sm text-gray-900 dark:text-gray-100">{{ t("settings.autoBackup") }}</div>
                    <div class="text-xs text-gray-500 dark:text-gray-400">{{ t("settings.autoBackupHint") }}</div>
                  </div>
                  <div class="shrink-0">
                    <Toggle :checked="autoBackup" @change="onAutoBackupToggle" />
                  </div>
                </div>
                <Button small outline rounded class="w-full" :disabled="busy" @click="exportLocalEnc">
                  {{ t("settings.exportLocal") }}
                </Button>
              </div>
            </div>
            <div class="px-4 py-3">
              <div class="w-full space-y-2">
                <Button small outline rounded class="w-full" @click="toggleHistory">
                  {{ historyOpen ? t("settings.hideSnapshots") : t("settings.refreshSnapshots") }}
                </Button>
                <ul v-if="historyOpen && snapshots && snapshots.length > 0" class="space-y-1">
                  <li
                    v-for="meta in snapshots"
                    :key="meta.fileId"
                    class="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800"
                  >
                    <div class="min-w-0">
                      <div class="truncate text-xs font-medium text-gray-900 dark:text-gray-100">{{ meta.name }}</div>
                      <div class="text-xs text-gray-500 dark:text-gray-400">
                        {{ meta.createdAt.slice(0, 10) }} · {{ meta.counts.operations ?? 0 }} ops
                      </div>
                    </div>
                    <div class="flex shrink-0 gap-1">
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
            </div>
            <div class="px-4 py-3">
              <div class="w-full space-y-2">
                <div class="text-sm text-gray-900 dark:text-gray-100">{{ t("settings.recoveryKey") }}</div>
                <div class="text-xs text-gray-500 dark:text-gray-400">{{ t("settings.recoveryKeyHint") }}</div>
                <div v-if="storedKeyFingerprint()" class="text-xs tabular-nums text-gray-400">
                  {{ storedKeyFingerprint() }}
                </div>
                <div class="flex gap-2">
                  <Button small outline rounded class="flex-1" @click="exportRecoveryKey">
                    {{ t("settings.exportKey") }}
                  </Button>
                  <Button small outline rounded class="flex-1" @click="pickKeyFile">
                    {{ t("settings.importKey") }}
                  </Button>
                </div>
                <input ref="keyFileInput" type="file" accept=".txt,text/plain" class="hidden" @change="onKeyFile" />
              </div>
            </div>
          </div>
        </div>

        <p v-if="syncMsg" class="mt-2 rounded-lg bg-green-50 px-3 py-2 text-xs text-green-700 dark:bg-green-950/60 dark:text-green-300">
          {{ syncMsg }}
        </p>
        <p v-if="syncError" class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/60 dark:text-red-300">
          {{ syncError }}
        </p>

        <!-- Migration from legacy backend -->
        <div class="mt-3 card overflow-hidden">
          <div>
            <div class="px-4 py-3">
              <div class="w-full space-y-2">
                <div class="text-sm text-gray-900 dark:text-gray-100">{{ t("settings.migrateTitle") }}</div>
                <div class="text-xs text-gray-500 dark:text-gray-400">{{ t("settings.migrateWarning") }}</div>
                <input v-model="migrationUrl" type="url" :placeholder="t('settings.backendUrl')" :class="inputClass" />
                <input v-model="migrationApiKey" type="password" :placeholder="t('settings.apiKey')" :class="inputClass" />
                <Button small filled rounded class="w-full" :disabled="migrating" @click="runMigration">
                  {{ t("settings.migrate") }}
                </Button>
                <p v-if="migrationMsg" class="text-xs text-green-600 dark:text-green-400">{{ migrationMsg }}</p>
                <p v-if="migrationError" class="text-xs text-red-600 dark:text-red-400">{{ migrationError }}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- ============ APPEARANCE ============ -->
      <section>
        <h2 class="mb-2 px-1 text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
          {{ t("settings.sectionAppearance") }}
        </h2>
        <div class="card space-y-3 p-3">
          <div>
            <div class="mb-1 text-xs text-gray-500 dark:text-gray-400">{{ t("settings.theme") }}</div>
            <Segmented sm>
              <SegmentedButton :active="ui.themeMode === 'system'" @click="ui.setThemeMode('system')">
                {{ t("settings.themeSystem") }}
              </SegmentedButton>
              <SegmentedButton :active="ui.themeMode === 'light'" @click="ui.setThemeMode('light')">
                {{ t("settings.themeLight") }}
              </SegmentedButton>
              <SegmentedButton :active="ui.themeMode === 'dark'" @click="ui.setThemeMode('dark')">
                {{ t("settings.themeDark") }}
              </SegmentedButton>
            </Segmented>
          </div>
          <div>
            <div class="mb-1 text-xs text-gray-500 dark:text-gray-400">{{ t("settings.language") }}</div>
            <Segmented sm>
              <SegmentedButton :active="ui.locale === 'ru'" @click="ui.setLocaleValue('ru')">Русский</SegmentedButton>
              <SegmentedButton :active="ui.locale === 'en'" @click="ui.setLocaleValue('en')">English</SegmentedButton>
            </Segmented>
          </div>
          <div>
            <div class="mb-1 text-xs text-gray-500 dark:text-gray-400">{{ t("settings.displayCurrency") }}</div>
            <select
              :value="ui.displayCurrency"
              class="w-36 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              @change="ui.setDisplayCurrency(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="c in ACCOUNT_CURRENCIES" :key="c" :value="c">{{ c }}</option>
            </select>
          </div>
        </div>
      </section>

      <!-- ============ ABOUT ============ -->
      <section>
        <h2 class="mb-2 px-1 text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
          {{ t("settings.sectionAbout") }}
        </h2>
        <div class="card overflow-hidden">
          <div class="divide-y divide-gray-100 dark:divide-gray-800">
            <div class="px-4 py-3">
              <div class="w-full text-xs text-gray-500 dark:text-gray-400">
                {{ t("settings.version") }}: v{{ APP_VERSION }} · {{ t("app.name") }}
              </div>
            </div>
            <div class="px-4 py-3">
              <div class="w-full text-xs text-gray-500 dark:text-gray-400">{{ t("settings.installHint") }}</div>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- Account create/edit sheet -->
    <Teleport to="body">
      <Sheet :opened="accountSheetOpen" @backdropclick="accountSheetOpen = false">
        <div class="flex flex-col gap-3 p-4">
          <h2 class="text-center text-base font-semibold text-gray-900 dark:text-gray-100">
            {{ accountEdit ? t("settings.editAccount") : t("settings.addAccount") }}
          </h2>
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
            <select v-model="accountForm.currency" class="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
              <option v-for="c in ACCOUNT_CURRENCIES" :key="c" :value="c">{{ c }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t("settings.accountNote") }}
            <input v-model="accountForm.note" type="text" :class="inputClass" />
          </label>
          <template v-if="accountEdit">
            <Button small outline rounded class="w-full" @click="importBalancesFor(accountEdit.id)">
              {{ t("settings.importBalances") }}
            </Button>
            <Button v-if="!accountEdit.parent_id" color="red" filled rounded class="w-full" @click="deleteAccount">
              {{ t("common.delete") }}
            </Button>
          </template>
          <div class="flex gap-2">
            <Button outline rounded class="flex-1" @click="accountSheetOpen = false">
              {{ t("common.cancel") }}
            </Button>
            <Button filled rounded class="flex-1" :disabled="!accountForm.name.trim()" @click="saveAccount">
              {{ t("common.save") }}
            </Button>
          </div>
        </div>
      </Sheet>
    </Teleport>
  </div>
</template>