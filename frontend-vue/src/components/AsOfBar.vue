<script setup lang="ts">
/** Global view bar: as-of date (non-persisted, defaults to today) + display currency. */
import { useI18n } from "vue-i18n";
import { useUiStore } from "@/stores/ui";
import { todayIso } from "@/utils/dates";

const { t } = useI18n();
const ui = useUiStore();

const CURRENCIES = ["RUB", "USD", "EUR", "PLN", "BYN"] as const;

function onDate(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  if (value) ui.setAsOf(value);
}

function onCurrency(event: Event): void {
  ui.setDisplayCurrency((event.target as HTMLSelectElement).value);
}
</script>

<template>
  <div
    class="sticky top-0 z-30 flex items-center gap-3 border-b border-gray-200/70 bg-gray-50/90 px-4 py-2 backdrop-blur dark:border-gray-800 dark:bg-gray-950/90"
  >
    <label class="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
      {{ t("view.asOf") }}
      <input
        type="date"
        :value="ui.asOf"
        @change="onDate"
        class="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      />
    </label>
    <button
      v-if="ui.asOf !== todayIso()"
      type="button"
      class="text-xs text-blue-600 dark:text-blue-400"
      @click="ui.resetAsOf()"
    >
      {{ t("view.today") }}
    </button>
    <select
      :value="ui.displayCurrency"
      @change="onCurrency"
      class="ml-auto rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
    >
      <option v-for="c in CURRENCIES" :key="c" :value="c">{{ c }}</option>
    </select>
  </div>
</template>