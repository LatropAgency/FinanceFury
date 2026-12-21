<script setup lang="ts">
/** Tinted-initials chip for a ticker (ISS has no logo source). Decorative —
 *  the ticker text always sits next to it, so it's hidden from AT. */
import { computed } from "vue";
import { AVATAR_TONES, avatarInitials, avatarTone } from "@/utils/avatar";

const props = defineProps<{ ticker: string }>();

const tone = computed(() => AVATAR_TONES[avatarTone(props.ticker)]);
const initials = computed(() => avatarInitials(props.ticker));
</script>

<template>
  <span
    class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
    :class="tone"
    aria-hidden="true"
  >
    {{ initials }}
  </span>
</template>
