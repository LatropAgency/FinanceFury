<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { App, Provider } from "konsta/vue";
import { storeToRefs } from "pinia";
import { useUiStore } from "@/stores/ui";
import { usePricesStore } from "@/stores/prices";
import BootGate from "@/app/BootGate.vue";
import TabIcon from "@/components/TabIcon.vue";

const ui = useUiStore();
const prices = usePricesStore();
const { dark } = storeToRefs(ui);
const route = useRoute();
const router = useRouter();

/**
 * Last refresh failures (quotes + CBR), surfaced app-wide — a silent failure
 * means stale prices with no indication. Portfolio renders the same detail
 * inline, so the global banner is suppressed there.
 */
const syncErrors = computed(() => [
  ...(prices.quoteResult?.errors ?? []),
  ...(prices.cbrResult?.errors ?? []),
]);

onMounted(() => ui.initTheme());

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
            <div
              v-if="syncErrors.length > 0 && route.name !== 'portfolio'"
              class="mx-4 mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
              role="status"
            >
              {{ $t("portfolio.refreshErrors", { errors: syncErrors.join("; ") }) }}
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
              :aria-label="$t(tab.labelKey)"
              :title="$t(tab.labelKey)"
              :aria-current="route.name === tab.name ? 'page' : undefined"
              @click="router.push(tab.to)"
            >
              <TabIcon :name="tab.name" class="h-7 w-7" />
              <span class="icon-tab-dot" aria-hidden="true"></span>
            </button>
          </nav>
        </div>
      </App>
    </BootGate>
  </Provider>
</template>