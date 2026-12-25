<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { App, Provider } from "konsta/vue";
import { storeToRefs } from "pinia";
import { useUiStore } from "@/stores/ui";
import { usePricesStore } from "@/stores/prices";
import { useSyncStore } from "@/stores/sync";
import { routeTickers } from "@/quotes/engine";
import { PROXY_DISABLED, hasQuoteProxy, runtimeProxyDisabled } from "@/quotes/proxy";
import { formatDate, todayIso } from "@/utils/dates";
import { runBackup } from "@core/sync/backup";
import BootGate from "@/app/BootGate.vue";
import TabIcon from "@/components/TabIcon.vue";

const ui = useUiStore();
const prices = usePricesStore();
const sync = useSyncStore();
const { dark } = storeToRefs(ui);
const route = useRoute();
const router = useRouter();

/**
 * Last refresh failures (quotes / CBR / price backfill / FX archive),
 * surfaced app-wide — a silent failure means stale data with no indication.
 * Portfolio renders the same detail inline, so the global banner is
 * suppressed there.
 */
const syncErrors = computed(() => [
  ...(prices.quoteResult?.errors ?? []),
  ...(prices.cbrResult?.errors ?? []),
  ...(prices.backfillResult?.errors ?? []),
  ...(prices.fxHistoryResult?.errors ?? []),
]);

/**
 * Degraded state: MOEX targets exist but no proxy is configured — the Russian
 * Trusted Root CA is not in browser trust stores, so those fetches can only
 * fail. Say so instead of letting prices silently age; link to Settings where
 * the proxy URL can be set. `runtimeProxy` is reactive (via hasQuoteProxy),
 * so the banner disappears the moment the user saves a URL. `VITE_PROXY_DISABLED=1`
 * or the runtime disable switch (Settings → Advanced) are deliberate
 * direct-fetch setups (trusted chain), not a missing config — no banner there.
 */
const moexDegraded = computed(() => {
  const moex = routeTickers(prices.quoteTargets.map((q) => q.ticker)).moex;
  return moex.length > 0 && !hasQuoteProxy() && !PROXY_DISABLED && !runtimeProxyDisabled.value;
});

/** Stale prices: valued instruments exist but no quote row is dated today. */
const stalePrices = computed(() => {
  if (prices.quoteTargets.length === 0) return false;
  const latest = prices.latestQuoteDate;
  return latest !== "" && latest < todayIso();
});

function onOnline(): void {
  prices.retryFailedSync();
}

/** Retry a failed backup: runBackup records the outcome in meta either way,
 * so the banner clears on success and refreshes its message on failure. */
const backupBusy = ref(false);
async function retryBackup(): Promise<void> {
  if (backupBusy.value) return;
  backupBusy.value = true;
  try {
    await runBackup();
  } catch {
    // outcome already recorded in meta by runBackup
  }
  backupBusy.value = false;
  await sync.refresh();
}

/** A background backup may have failed while the app was suspended — re-read
 * the meta outcome whenever the document becomes visible again. */
function onVisibility(): void {
  if (document.visibilityState === "visible") void sync.refresh();
}

onMounted(() => {
  ui.initTheme();
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibility);
  void sync.refresh();
});
onBeforeUnmount(() => {
  window.removeEventListener("online", onOnline);
  document.removeEventListener("visibilitychange", onVisibility);
});

const TABS = [
  { name: "capital", to: "/", labelKey: "tabs.capital" },
  { name: "portfolio", to: "/portfolio", labelKey: "tabs.portfolio" },
  { name: "calendar", to: "/calendar", labelKey: "tabs.calendar" },
  { name: "goals", to: "/goals", labelKey: "tabs.goals" },
  { name: "operations", to: "/operations", labelKey: "tabs.operations" },
  { name: "settings", to: "/settings", labelKey: "tabs.settings" },
] as const;

/** No tabbar on 404 — nothing to navigate back to from there. */
const showTabbar = computed(() => route.name !== "not-found");
</script>

<template>
  <Provider theme="ios" :dark="dark">
    <BootGate>
      <App class="!static">
        <div class="flex min-h-dvh flex-col md:flex-row">
          <aside
            id="app-sidebar"
            v-if="showTabbar"
            class="sidebar hidden md:flex md:w-60 md:shrink-0 md:flex-col"
            :class="{ 'sidebar-collapsed': ui.sidebarCollapsed }"
          >
            <div class="sidebar-top">
              <span class="sidebar-brand">{{ $t("app.name") }}</span>
              <button
                type="button"
                class="burger"
                :aria-label="$t('tabs.menu')"
                :aria-expanded="!ui.sidebarCollapsed"
                aria-controls="app-sidebar"
                :title="$t('tabs.menu')"
                @click="ui.sidebarCollapsed = !ui.sidebarCollapsed"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M4 6.5h16M4 12h16M4 17.5h16" />
                </svg>
              </button>
            </div>
            <nav class="flex-1 space-y-1 px-3">
              <button
                v-for="tab in TABS"
                :key="tab.name"
                class="sidebar-link"
                :class="{ 'sidebar-link-active': route.name === tab.name }"
                :title="ui.sidebarCollapsed ? $t(tab.labelKey) : undefined"
                @click="router.push(tab.to)"
              >
                <TabIcon :name="tab.name" class="h-5 w-5 shrink-0" />
                <span class="sidebar-label">{{ $t(tab.labelKey) }}</span>
              </button>
            </nav>
          </aside>
          <!-- pb reserves the fixed tabbar strip (66px + home-indicator inset)
               so the last rows of every page clear it on mobile; the desktop
               sidebar layout has no bar. -->
          <main
            class="min-w-0 flex-1 pb-[calc(4.25rem_+_var(--k-safe-area-bottom))] md:pb-0"
            :class="{ 'full-width': ui.fullWidth }"
          >
            <!-- Stale quotes only matter where values get priced: Capital shows
                 them here, Portfolio renders the same detail inline. Goals /
                 Calendar / Operations don't depend on price freshness. -->
            <div
              v-if="((syncErrors.length > 0 || moexDegraded) && route.name !== 'portfolio') || (stalePrices && route.name === 'capital')"
              class="mx-4 mt-3 space-y-2"
            >
              <div
                v-if="syncErrors.length > 0"
                class="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                role="status"
              >
                {{ $t("portfolio.refreshErrors", { errors: syncErrors.join("; ") }) }}
              </div>
              <div
                v-if="moexDegraded && route.name !== 'settings'"
                class="flex items-start justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                role="status"
              >
                <span>{{ $t("banner.moexNoProxy") }}</span>
                <button
                  type="button"
                  class="shrink-0 font-semibold underline"
                  @click="router.push('/settings')"
                >
                  {{ $t("tabs.settings") }}
                </button>
              </div>
              <div
                v-if="stalePrices && route.name === 'capital'"
                class="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                role="status"
              >
                {{ $t("banner.stalePrices", { date: formatDate(prices.latestQuoteDate, ui.localeTag) }) }}
              </div>
            </div>
            <!-- Backup failure: shown on every route (including Portfolio, where
                 the quote banners are suppressed but nothing replaces this one).
                 Hidden while signed out — a deliberate disconnect is not a failure. -->
            <div v-if="sync.backupError && sync.signedIn" class="mx-4 mt-3">
              <div
                class="flex items-start justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                role="status"
              >
                <span>{{ $t("banner.backupFailed", { message: sync.backupError.message }) }}</span>
                <button
                  type="button"
                  class="shrink-0 font-semibold underline disabled:opacity-50"
                  :disabled="backupBusy"
                  @click="() => void retryBackup()"
                >
                  {{ $t("common.retry") }}
                </button>
              </div>
            </div>
            <router-view v-slot="{ Component }">
              <Transition name="page" mode="out-in">
                <component :is="Component" />
              </Transition>
            </router-view>
          </main>
          <!-- fixed, not sticky: iOS Safari drops a sticky-bottom bar out of the
               viewport while long lists scroll (it "flies in" from below);
               fixed ignores any containing-block/overflow ancestor entirely. -->
          <nav v-if="showTabbar" class="icon-tabbar flex fixed inset-x-0 bottom-0 z-40 pb-safe md:hidden">
            <button
              v-for="tab in TABS"
              :key="tab.name"
              type="button"
              class="icon-tab-link"
              :class="{ 'icon-tab-link-active': route.name === tab.name }"
              :aria-current="route.name === tab.name ? 'page' : undefined"
              @click="router.push(tab.to)"
            >
              <TabIcon :name="tab.name" class="h-6 w-6" />
              <span class="icon-tab-label">{{ $t(tab.labelKey) }}</span>
            </button>
          </nav>
        </div>
      </App>
    </BootGate>
  </Provider>
</template>