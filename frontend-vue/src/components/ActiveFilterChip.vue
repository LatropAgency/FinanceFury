<script setup lang="ts">
/** Removable chip for an active filter — shared by the Operations and
    Portfolio filter toolbars. */
import { useI18n } from "vue-i18n";

const props = defineProps<{ name: string }>();
const emit = defineEmits<{ remove: [] }>();

const { t } = useI18n();
</script>

<template>
  <button
    type="button"
    class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1.5 text-sm text-white"
    :aria-label="t('filters.remove', { name: props.name })"
    @click="emit('remove')"
  >
    {{ props.name }}
    <span aria-hidden="true" class="text-xs leading-none">×</span>
  </button>
</template>