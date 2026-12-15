<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { App, Provider, Tabbar, TabbarLink } from "konsta/vue";
import { storeToRefs } from "pinia";
import { useUiStore } from "@/stores/ui";
import BootGate from "@/app/BootGate.vue";
import TabIcon from "@/components/TabIcon.vue";

const ui = useUiStore();
const { dark } = storeToRefs(ui);
const route = useRoute();
const router = useRouter();

onMounted(() => ui.initTheme());

const TABS = [
  { name: "capital", to: "/", labelKey: "tabs.capital" },
  { name: "portfolio", to: "/portfolio", labelKey: "tabs.portfolio" },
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
        <div class="flex min-h-dvh flex-col">
          <main class="flex-1">
            <router-view v-slot="{ Component }">
              <Transition name="page" mode="out-in">
                <component :is="Component" />
              </Transition>
            </router-view>
          </main>
          <Tabbar v-if="showTabbar" icons labels class="sticky bottom-0 z-40 pb-safe">
            <TabbarLink
              v-for="tab in TABS"
              :key="tab.name"
              :active="route.name === tab.name"
              @click="router.push(tab.to)"
            >
              <template #icon>
                <TabIcon :name="tab.name" />
              </template>
              <template #label>{{ $t(tab.labelKey) }}</template>
            </TabbarLink>
          </Tabbar>
        </div>
      </App>
    </BootGate>
  </Provider>
</template>