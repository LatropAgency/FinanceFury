<script setup lang="ts">
/**
 * First-launch gate (ported from frontend/src/app/BootGate.tsx).
 *
 * Boot sequence:
 *  1. requestPersistence() (iOS Safari eviction guard) + handle OAuth redirect.
 *  2. Not signed in → sign-in screen (first launch or re-auth after invalid_grant).
 *  3. Signed in, setup incomplete → check Drive appfolder:
 *       - snapshots exist → restore latest (Drive is authoritative);
 *       - empty          → ensureKey + runBackup (snapshot #1);
 *       - unreachable    → cached mode if local DB has data, else blocked.
 *  4. Signed in, setup complete → token sanity check; clobber-guard: restore from
 *     Drive only when local storage was evicted empty (never overwrite live data).
 *
 * KeyMismatchError during restore stops the walk and offers key import.
 */
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button, Preloader } from "konsta/vue";

import { inputClass } from "@/utils/inputStyles";

import { getMeta, isDbEmpty, requestPersistence, setMeta } from "@core/db/schema";
import {
  ReauthRequiredError,
  getAccessToken,
  handleRedirectIfNeeded,
  isSignedIn,
  startSignIn,
} from "@core/drive/auth";
import { listSnapshots, type SnapshotMeta } from "@core/drive/api";
import { ensureKey, runBackup, scheduleVisibilityBackup } from "@core/sync/backup";
import { initRuntimeProxy } from "@/quotes/proxy";
import { isAutoBackupEnabled, setAutoBackupEnabled, stopAutoBackup } from "@core/sync/autoBackup";
import { KeyMismatchError, restoreLatest } from "@core/sync/restore";
import { importKey } from "@core/crypto/snapshotCrypto";
import { useDataStore } from "@/stores/data";
import { usePricesStore } from "@/stores/prices";

const SETUP_META_KEY = "setupComplete";
// Persisted "Continue without Drive" choice: later boots skip the sign-in
// screen and go straight to local mode while local data exists. Settings keeps
// sign-in reachable, so the choice is never a trap.
const DRIVE_SKIPPED_META_KEY = "driveSkipped";

// Dev-only escape hatch: VITE_SKIP_DRIVE=1 (gitignored .env.local) + dev
// server → skip the Drive gate entirely. Local Dexie only, no OAuth, no
// backups. Dead code in production builds (import.meta.env.DEV is false).
const DEV_SKIP_DRIVE = import.meta.env.DEV && import.meta.env.VITE_SKIP_DRIVE === "1";

type Phase =
  | { kind: "booting" }
  | { kind: "working"; label: string }
  | { kind: "signin"; note?: string }
  | { kind: "blocked"; message: string }
  | { kind: "key-required"; message: string }
  | { kind: "ready" };

const { t } = useI18n();

const phase = ref<Phase>({ kind: "booting" });
const cachedMode = ref(false);
const driveSkippedMode = ref(false);
const keyInput = ref("");
let booted = false;
let stopVisibility: (() => void) | null = null;
let dataLoaded = false;

const data = useDataStore();
const prices = usePricesStore();

const isNetworkError = (err: unknown): boolean =>
  !(err instanceof ReauthRequiredError) && !(err instanceof KeyMismatchError);

function enterCachedMode(dbEmpty: boolean): void {
  if (dbEmpty) {
    phase.value = { kind: "blocked", message: t("boot.driveUnreachableEmpty") };
  } else {
    cachedMode.value = true;
    phase.value = { kind: "ready" };
  }
}

async function boot(): Promise<void> {
  // Runtime proxy settings (Settings → Advanced: URL + disable flag) must be
  // live before any quote fetch below; a failed meta read falls back to the
  // build-time env URL.
  await initRuntimeProxy();

  if (DEV_SKIP_DRIVE) {
    phase.value = { kind: "ready" };
    return;
  }

  await requestPersistence().catch(() => false);

  let redirect: "signed-in" | "none" | "error" = "none";
  try {
    redirect = await handleRedirectIfNeeded();
  } catch {
    redirect = "error";
  }

  if (!isSignedIn()) {
    // A previous "Continue without Drive" choice persists: boot straight into
    // local mode while local data exists. An empty DB still shows the sign-in
    // screen (nothing local to protect; Drive setup is the sane first step).
    if ((await getMeta(DRIVE_SKIPPED_META_KEY)) === "true" && !(await isDbEmpty())) {
      driveSkippedMode.value = true;
      phase.value = { kind: "ready" };
      return;
    }
    phase.value = {
      kind: "signin",
      note: redirect === "error" ? t("boot.signInFailed") : undefined,
    };
    return;
  }

  // Signed in. Setup-complete installs skip the appfolder walk.
  const setupDone = (await getMeta(SETUP_META_KEY)) === "true";

  if (setupDone) {
    try {
      await getAccessToken();
      // Clobber-guard: restore only when local storage was evicted empty.
      if (await isDbEmpty()) {
        const metas: SnapshotMeta[] = await listSnapshots();
        if (metas.length > 0) {
          phase.value = { kind: "working", label: t("boot.evictRestore") };
          await restoreLatest();
        }
      }
      cachedMode.value = false;
      phase.value = { kind: "ready" };
    } catch (err) {
      if (err instanceof ReauthRequiredError) {
        phase.value = { kind: "signin", note: t("boot.sessionExpired") };
      } else if (isNetworkError(err)) {
        enterCachedMode(await isDbEmpty());
      } else {
        phase.value = {
          kind: "blocked",
          message: t("boot.unexpectedError", {
            message: err instanceof Error ? err.message : String(err),
          }),
        };
      }
    }
    return;
  }

  // First launch: the Drive appfolder decides init vs restore.
  let metas: SnapshotMeta[];
  try {
    metas = await listSnapshots();
  } catch (err) {
    if (err instanceof ReauthRequiredError) {
      phase.value = { kind: "signin", note: t("boot.sessionExpired") };
    } else if (isNetworkError(err)) {
      enterCachedMode(await isDbEmpty());
    } else {
      phase.value = {
        kind: "blocked",
        message: t("boot.unexpectedError", {
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
    return;
  }

  try {
    if (metas.length > 0) {
      phase.value = { kind: "working", label: t("boot.restoring") };
      await restoreLatest();
    } else {
      phase.value = { kind: "working", label: t("boot.firstSnapshot") };
      await ensureKey();
      await runBackup();
    }
    await setMeta(SETUP_META_KEY, "true");
    cachedMode.value = false;
    phase.value = { kind: "ready" };
  } catch (err) {
    if (err instanceof KeyMismatchError) {
      phase.value = { kind: "key-required", message: t("boot.keyRequiredMessage") };
    } else {
      phase.value = {
        kind: "blocked",
        message: t("boot.setupFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
  }
}

onMounted(() => {
  if (booted) return; // double-mount guard (HMR / StrictMode-equivalent)
  booted = true;
  void boot();
});

// Backup triggers only once the app is live.
watch(phase, (p) => {
  if (p.kind === "ready") {
    // Restore/first-snapshot wrote to Dexie behind the store's back; load
    // the in-memory ReadData exactly once, after any restore has finished.
    if (!dataLoaded) {
      dataLoaded = true;
      data
        .loadAll()
        .then(() => {
          // Quotes must never depend on a manual press: refresh silently
          // after the store is loaded (throttled; failures keep cached rows).
          // Defensive catch — a quote failure must never surface as loadFailed.
          prices.autoRefreshOnBoot().catch(() => {});
        })
        .catch((err) => {
          // A failed initial load must not pass silently as empty data.
          dataLoaded = false;
          phase.value = {
            kind: "blocked",
            message: t("boot.loadFailed", {
              message: err instanceof Error ? err.message : String(err),
            }),
          };
        });
    }
    if (DEV_SKIP_DRIVE) return; // no Drive sync in dev-skip mode
    void isAutoBackupEnabled().then(setAutoBackupEnabled);
    stopVisibility = scheduleVisibilityBackup();
  } else if (stopVisibility) {
    stopAutoBackup();
    stopVisibility();
    stopVisibility = null;
  }
});

onBeforeUnmount(() => {
  if (stopVisibility) {
    stopAutoBackup();
    stopVisibility();
    stopVisibility = null;
  }
});

async function onSignIn(): Promise<void> {
  try {
    await startSignIn();
  } catch (err) {
    // Surface the reason (missing client ID, insecure origin) instead of
    // dying silently and looking like a dead button.
    console.error(err);
    phase.value = { kind: "signin", note: err instanceof Error ? err.message : String(err) };
  }
}

// Local-only mode: enter the app without Drive. The phase watch loads data and
// refreshes quotes; backup triggers and the sync banner stay inactive signed out.
function onSkipDrive(): void {
  void setMeta(DRIVE_SKIPPED_META_KEY, "true");
  phase.value = { kind: "ready" };
}

async function onImportKey(): Promise<void> {
  try {
    await importKey(keyInput.value.trim());
    phase.value = { kind: "working", label: t("boot.restoring") };
    await restoreLatest();
    await setMeta(SETUP_META_KEY, "true");
    phase.value = { kind: "ready" };
  } catch (err) {
    if (err instanceof KeyMismatchError) {
      phase.value = { kind: "key-required", message: t("boot.keyNoMatch") };
    } else {
      phase.value = {
        kind: "blocked",
        message: t("boot.restoreFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
  }
}
</script>

<template>
  <template v-if="phase.kind === 'ready'">
    <div
      v-if="cachedMode || driveSkippedMode"
      class="bg-amber-100 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
    >
      {{ driveSkippedMode ? t("localMode") : t("cachedMode") }}
    </div>
    <slot />
  </template>

  <div
    v-else-if="phase.kind === 'booting' || phase.kind === 'working'"
    class="flex min-h-dvh items-center justify-center p-6"
  >
    <div class="flex items-center gap-3">
      <Preloader />
      <span class="text-[17px]">
        {{ phase.kind === "working" ? phase.label : t("boot.starting") }}
      </span>
    </div>
  </div>

  <div
    v-else-if="phase.kind === 'signin'"
    class="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-6"
  >
    <h1 class="text-2xl font-semibold">{{ t("app.name") }}</h1>
    <p class="text-[15px] text-slate-500 dark:text-slate-400">{{ t("boot.signInHint") }}</p>
    <div
      v-if="phase.note"
      class="rounded-xl bg-sky-50 p-3 text-sm text-sky-800 dark:bg-sky-950/60 dark:text-sky-200"
    >
      {{ phase.note }}
    </div>
    <Button rounded class="w-full" @click="onSignIn">{{ t("boot.signInButton") }}</Button>
    <Button outline rounded class="w-full" @click="onSkipDrive">
      {{ t("boot.skipDriveButton") }}
    </Button>
  </div>

  <div
    v-else-if="phase.kind === 'blocked'"
    class="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-6"
  >
    <h1 class="text-2xl font-semibold">{{ t("app.name") }}</h1>
    <div class="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/60 dark:text-red-200">
      {{ phase.message }}
    </div>
    <Button rounded class="w-full" @click="() => void boot()">{{ t("common.retry") }}</Button>
  </div>

  <div v-else class="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-6">
    <h1 class="text-2xl font-semibold">{{ t("boot.keyRequiredTitle") }}</h1>
    <div
      class="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
    >
      {{ phase.message }}
    </div>
    <textarea
      v-model="keyInput"
      :placeholder="t('boot.keyInputLabel')"
      rows="3"
      class="font-mono"
      :class="inputClass"
    />
    <div class="flex gap-2">
      <Button
        rounded
        class="flex-1"
        :disabled="!keyInput.trim()"
        @click="() => void onImportKey()"
      >
        {{ t("boot.keyImportButton") }}
      </Button>
      <Button outline rounded class="flex-1" @click="() => void boot()">{{ t("common.retry") }}</Button>
    </div>
  </div>
</template>