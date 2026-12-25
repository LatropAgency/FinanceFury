<script setup lang="ts">
/** Empty state with a single CTA to Settings › Data (plan IA); message/cta
    overridable per tab where the generic wording doesn't fit. */
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { Button } from "konsta/vue";

const props = defineProps<{ message?: string; cta?: string }>();

const { t } = useI18n();
const router = useRouter();
</script>

<template>
  <div class="flex flex-col items-center gap-3 px-6 py-12 text-center">
    <p class="text-sm text-gray-500 dark:text-gray-400">{{ props.message ?? t("empty.message") }}</p>
    <Button small filled rounded blue @click="router.push('/settings')">
      {{ props.cta ?? t("empty.cta") }}
    </Button>
  </div>
</template>