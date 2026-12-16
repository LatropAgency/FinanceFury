<script setup lang="ts">
/** Tinted icon chip for settings rows — iOS-Settings-style colored glyph. */
const props = withDefaults(
  defineProps<{
    name:
      | "wallet"
      | "plus"
      | "download"
      | "file"
      | "percent"
      | "cloud"
      | "cloudDown"
      | "repeat"
      | "lock"
      | "clock"
      | "shield"
      | "warning"
      | "theme"
      | "globe"
      | "banknote"
      | "chart"
      | "info"
      | "check";
    tone?: "blue" | "indigo" | "purple" | "green" | "teal" | "amber" | "orange" | "red" | "gray" | "brand";
  }>(),
  { tone: "blue" },
);

const TONE_CLASS: Record<NonNullable<typeof props.tone>, string> = {
  blue: "si-blue",
  indigo: "si-indigo",
  purple: "si-purple",
  green: "si-green",
  teal: "si-teal",
  amber: "si-amber",
  orange: "si-orange",
  red: "si-red",
  gray: "si-gray",
  brand: "si-brand",
};
</script>

<template>
  <span class="setting-icon" :class="TONE_CLASS[tone] ?? 'si-blue'" aria-hidden="true">
    <svg
      v-if="name === 'wallet'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <rect x="3" y="6" width="18" height="13" rx="2.5" />
      <path d="M3 10.5h18" />
      <path d="M16.5 15h1.5" />
    </svg>
    <svg
      v-else-if="name === 'plus'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M12 5.5v13M5.5 12h13" />
    </svg>
    <svg
      v-else-if="name === 'download'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M12 4.5v10m0 0-4-4m4 4 4-4" />
      <path d="M4.5 19.5h15" />
    </svg>
    <svg
      v-else-if="name === 'file'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M7 3.5h7l4 4v13H7z" />
      <path d="M14 3.5V8h4" />
    </svg>
    <svg
      v-else-if="name === 'percent'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M18.5 5.5l-13 13" />
      <circle cx="7" cy="7" r="2.5" />
      <circle cx="17" cy="17" r="2.5" />
    </svg>
    <svg
      v-else-if="name === 'cloud'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M7 18h10.5a4.2 4.2 0 0 0 .6-8.36 6 6 0 0 0-11.64 1.56A3.8 3.8 0 0 0 7 18z" />
    </svg>
    <svg
      v-else-if="name === 'cloudDown'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M7 13.5h10.5a4.2 4.2 0 0 0 .6-8.36 6 6 0 0 0-11.64 1.56A3.8 3.8 0 0 0 7 13.5z" />
      <path d="M12 12.5v7.5m0 0-2.8-2.8M12 20l2.8-2.8" />
    </svg>
    <svg
      v-else-if="name === 'repeat'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M17 2.5l3 3-3 3" />
      <path d="M4 12.5v-3a3 3 0 0 1 3-3h13" />
      <path d="M7 21.5l-3-3 3-3" />
      <path d="M20 11.5v3a3 3 0 0 1-3 3H4" />
    </svg>
    <svg
      v-else-if="name === 'lock'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <rect x="5.5" y="11" width="13" height="8.5" rx="2" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
    </svg>
    <svg
      v-else-if="name === 'clock'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
    <svg
      v-else-if="name === 'shield'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M12 3.5 5 6.2v4.8c0 4.6 2.9 7.6 7 9.2 4.1-1.6 7-4.6 7-9.2V6.2z" />
    </svg>
    <svg
      v-else-if="name === 'warning'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M12 4.5 21 19.5H3z" />
      <path d="M12 10.5V14" />
      <path d="M12 17h.01" />
    </svg>
    <svg
      v-else-if="name === 'theme'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
    </svg>
    <svg
      v-else-if="name === 'globe'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.7 2.5 2.7 14.5 0 17M12 3.5c-2.7 2.5-2.7 14.5 0 17" />
    </svg>
    <svg
      v-else-if="name === 'banknote'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <rect x="3" y="6.5" width="18" height="11" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6.5 12h.01M17.5 12h.01" />
    </svg>
    <svg
      v-else-if="name === 'chart'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M3.5 17l5-6 4 3 6-8" />
      <path d="M14.5 6h4v4" />
    </svg>
    <svg
      v-else-if="name === 'info'"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8h.01" />
      <path d="M12 11.5V16" />
    </svg>
    <svg
      v-else
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    >
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  </span>
</template>