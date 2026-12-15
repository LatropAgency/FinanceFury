<script setup lang="ts">
import { useI18n } from "vue-i18n";

const { t } = useI18n();
</script>

<template>
  <div class="flex min-h-dvh flex-col items-center justify-center gap-4 p-6">
    <p class="text-lg font-semibold">{{ t("notFound.title") }}</p>
    <RouterLink to="/" class="text-[15px] text-primary">
      {{ t("notFound.back") }}
    </RouterLink>
  </div>
</template>