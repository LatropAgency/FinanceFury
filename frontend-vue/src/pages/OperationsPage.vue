<script setup lang="ts">
import { useI18n } from "vue-i18n";

const { t } = useI18n();
</script>

<template>
  <div class="p-6 text-center text-sm text-slate-400">{{ t("tabs.operations") }}</div>
</template>