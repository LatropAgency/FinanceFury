<script setup lang="ts">
/** Per-tab empty state with a single CTA to Settings › Data (plan IA). */
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { Button } from "konsta/vue";

const { t } = useI18n();
const router = useRouter();
</script>

<template>
  <div class="flex flex-col items-center gap-3 px-6 py-12 text-center">
    <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("empty.message") }}</p>
    <Button small filled rounded blue @click="router.push('/settings')">
      {{ t("empty.cta") }}
    </Button>
  </div>
</template>