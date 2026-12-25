<script setup lang="ts">
/** Konsta Chip wrapper with an iOS-blue selected state (Chip has no `active` prop). */
import { computed } from "vue";
import { Chip } from "konsta/vue";

const props = defineProps<{ active: boolean }>();
defineEmits<{ click: [] }>();

const colors = computed(() =>
  props.active
    ? {
        fillBgIos: "bg-blue-600",
        fillBgMaterial: "bg-blue-600",
        fillTextIos: "text-white",
        fillTextMaterial: "text-white",
      }
    : undefined,
);
</script>

<template>
  <Chip component="button" :colors="colors" :aria-pressed="props.active" class="shrink-0" @click="$emit('click')">
    <slot />
  </Chip>
</template>