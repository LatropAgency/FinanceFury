<script setup lang="ts">
/** Global view bar: as-of date (non-persisted, defaults to today). */
import { useI18n } from "vue-i18n";
import DatePicker from "@/components/DatePicker.vue";
import { useUiStore } from "@/stores/ui";
import { todayIso } from "@/utils/dates";

const { t } = useI18n();
const ui = useUiStore();

function onDate(value: string | null): void {
  if (value) ui.setAsOf(value);
}
</script>

<template>
  <div
    class="sticky top-0 z-30 flex items-center gap-2 border-b border-gray-200/70 bg-gray-50/90 px-4 py-2 backdrop-blur dark:border-gray-800 dark:bg-gray-950/90"
  >
    <span class="shrink-0 text-xs text-gray-500 dark:text-gray-400">
      {{ t("view.asOf") }}
    </span>
    <DatePicker compact smart :model-value="ui.asOf" @update:model-value="onDate" />
    <button
      v-if="ui.asOf !== todayIso()"
      type="button"
      class="ml-auto inline-flex min-h-11 shrink-0 items-center px-2 text-xs text-blue-600 dark:text-blue-400"
      @click="ui.resetAsOf()"
    >
      {{ t("view.today") }}
    </button>
  </div>
</template>