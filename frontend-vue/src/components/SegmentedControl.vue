<script setup lang="ts" generic="T extends string">
/** iOS-style segmented control — the single design for all multi-toggle
    pickers (ops ledger/income/realized, capital range, portfolio grouping,
    theme, language). Replaces konsta Segmented/SegmentedButton.

    The track scrolls horizontally when labels don't fit (e.g. 8 capital
    ranges in RU at 390px): labels stay whole and the page never widens. */

defineProps<{
  options: ReadonlyArray<{ value: T; label: string; ariaLabel?: string }>;
  modelValue: T;
}>();

const emit = defineEmits<{ "update:modelValue": [value: T] }>();

function select(value: T): void {
  emit("update:modelValue", value);
}
</script>

<template>
  <div class="segmented" role="group">
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      class="segmented-btn"
      :class="{ 'segmented-btn-active': opt.value === modelValue }"
      :aria-pressed="opt.value === modelValue"
      :aria-label="opt.ariaLabel"
      @click="select(opt.value)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>