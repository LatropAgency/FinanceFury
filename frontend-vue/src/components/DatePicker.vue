<script setup lang="ts">
/** iOS-style date picker: pill trigger + popover month calendar.
 *
 * The popup teleports to <body> and positions against the viewport, so it
 * escapes transformed/blurred ancestors (sheet panels use transform, AsOfBar
 * uses backdrop-blur — both become fixed-position containing blocks). z-60
 * sits above the bottom sheet (z-51) and its backdrop (z-50). */
import { computed, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { formatDate, formatSmartDate, isoToDate, todayIso } from "@/utils/dates";
import { useUiStore } from "@/stores/ui";

const props = withDefaults(
  defineProps<{
    /** Selected day (YYYY-MM-DD) or null for the placeholder state. */
    modelValue: string | null;
    /** Inclusive ISO lower bound; earlier days are disabled. */
    min?: string | null;
    /** Inclusive ISO upper bound; later days are disabled. */
    max?: string | null;
    /** Show the "Clear" action while a value is set. */
    clearable?: boolean;
    /** Text shown when no value is set. */
    placeholder?: string;
    /** Show Today/Yesterday on the trigger for recent dates. */
    smart?: boolean;
    /** Compact trigger for dense bars (AsOfBar, custom range row). */
    compact?: boolean;
  }>(),
  { min: null, max: null, clearable: false, placeholder: "", smart: false, compact: false },
);

const emit = defineEmits<{ "update:modelValue": [value: string | null] }>();

const { t } = useI18n();
const ui = useUiStore();

const triggerRef = ref<HTMLButtonElement | null>(null);
const open = ref(false);
const popStyle = ref<Record<string, string>>({});
// Month shown in the grid; snapped to the value (or today) on each open.
const viewYear = ref(0);
const viewMonth = ref(0);

/** Popup footprint, used to clamp it inside the viewport. Worst case: 6 week
 *  rows × 44px (h-11 cells) + header + weekdays + Clear button ≈ 408 — keep in
 *  sync with the cell classes below; max-h/overflow on the card is the backstop. */
const POP_W = 296;
const POP_H = 408;

const triggerLabel = computed(() => {
  if (!props.modelValue) return props.placeholder || "—";
  if (props.smart) {
    return formatSmartDate(props.modelValue, ui.localeTag, {
      today: t("view.today"),
      yesterday: t("picker.yesterday"),
    });
  }
  return formatDate(props.modelValue, ui.localeTag);
});

const triggerClass = computed(() => [
  "inline-flex min-w-0 items-center gap-2 rounded-lg border bg-white text-sm text-gray-900 transition-colors dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100",
  props.compact ? "px-2 py-1" : "w-full justify-between px-3 py-2",
  open.value ? "border-[#0a84ff]" : "border-gray-300",
]);

const monthLabel = computed(() => {
  const label = new Date(viewYear.value, viewMonth.value, 1).toLocaleDateString(ui.localeTag, {
    month: "long",
    year: "numeric",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
});

/** Localized weekday headers, Monday-first (2024-01-01 was a Monday). */
const weekdays = computed(() => {
  const fmt = new Intl.DateTimeFormat(ui.localeTag, { weekday: "short" });
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)));
});

interface DayCell {
  iso: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  selected: boolean;
  disabled: boolean;
}

const weeks = computed<DayCell[][]>(() => {
  const today = todayIso();
  const firstDow = (new Date(viewYear.value, viewMonth.value, 1).getDay() + 6) % 7;
  const cells: DayCell[] = [];
  for (let i = 0; i < 42; i++) {
    // Calendar arithmetic on local dates — no UTC drift.
    const d = new Date(viewYear.value, viewMonth.value, 1 - firstDow + i);
    const iso = todayIso(d);
    cells.push({
      iso,
      day: d.getDate(),
      inMonth: d.getMonth() === viewMonth.value,
      isToday: iso === today,
      selected: iso === props.modelValue,
      disabled:
        (props.min !== null && iso < props.min) || (props.max !== null && iso > props.max),
    });
  }
  const rows: DayCell[][] = [];
  for (let i = 0; i < 42; i += 7) rows.push(cells.slice(i, i + 7));
  // Trim trailing week(s) that contain no day of the viewed month.
  while (rows.length > 1 && rows[rows.length - 1]!.every((c) => !c.inMonth)) rows.pop();
  return rows;
});

function cellClass(cell: DayCell): string[] {
  const cls: string[] = [];
  if (cell.selected) {
    cls.push("bg-[#0a84ff] font-semibold text-white");
  } else if (cell.inMonth) {
    cls.push("text-gray-900 dark:text-gray-100");
    if (cell.isToday) cls.push("font-semibold text-[#0a84ff] dark:text-[#6ab1ff]");
    if (!cell.disabled) cls.push("hover:bg-gray-100 dark:hover:bg-gray-800");
  } else {
    cls.push("text-gray-300 dark:text-gray-600");
  }
  if (cell.disabled && !cell.selected) cls.push("opacity-30");
  return cls;
}

function shiftMonth(delta: number): void {
  const d = new Date(viewYear.value, viewMonth.value + delta, 1);
  viewYear.value = d.getFullYear();
  viewMonth.value = d.getMonth();
}

function openPicker(): void {
  if (open.value) {
    close();
    return;
  }
  const anchor = isoToDate(props.modelValue ?? todayIso());
  viewYear.value = anchor.getFullYear();
  viewMonth.value = anchor.getMonth();
  const r = triggerRef.value?.getBoundingClientRect();
  if (r) {
    const left = Math.max(8, Math.min(r.left, window.innerWidth - POP_W - 8));
    let top = r.bottom + 8;
    // Flip above the trigger when there is no room below.
    if (top + POP_H > window.innerHeight) top = Math.max(8, r.top - POP_H - 8);
    popStyle.value = { left: `${left}px`, top: `${top}px`, width: `${POP_W}px` };
  }
  open.value = true;
  // Capture phase: also catches scrolls of inner containers (sheet body).
  window.addEventListener("scroll", close, true);
  window.addEventListener("resize", close);
  window.addEventListener("keydown", onKey);
}

function close(): void {
  open.value = false;
  window.removeEventListener("scroll", close, true);
  window.removeEventListener("resize", close);
  window.removeEventListener("keydown", onKey);
}

function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") close();
}

function pick(cell: DayCell): void {
  if (cell.disabled) return;
  emit("update:modelValue", cell.iso);
  close();
}

function clear(): void {
  emit("update:modelValue", null);
  close();
}

onBeforeUnmount(close);
</script>

<template>
  <button
    ref="triggerRef"
    type="button"
    :class="triggerClass"
    :aria-expanded="open"
    @click="openPicker"
  >
    <span
      class="min-w-0 truncate tabular-nums"
      :class="modelValue ? '' : 'text-gray-400 dark:text-gray-500'"
    >
      {{ triggerLabel }}
    </span>
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      class="h-3.5 w-3.5 shrink-0 text-gray-400 dark:text-gray-500"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M8 3v4M16 3v4M3 11h18" />
    </svg>
  </button>

  <Teleport to="body">
    <Transition name="dp-fade">
      <div v-if="open" class="fixed inset-0 z-[55]" @click="close" />
    </Transition>
    <Transition name="dp-pop">
      <div
        v-if="open"
        class="card fixed z-[60] max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-2xl p-3"
        :style="popStyle"
        role="dialog"
        aria-modal="true"
      >
        <div class="flex items-center justify-between pb-1.5">
          <button
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 active:bg-gray-200 dark:text-gray-400 dark:hover:bg-gray-800"
            @click="shiftMonth(-1)"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <span class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            {{ monthLabel }}
          </span>
          <button
            type="button"
            class="flex h-11 w-11 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 active:bg-gray-200 dark:text-gray-400 dark:hover:bg-gray-800"
            @click="shiftMonth(1)"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </div>

        <div class="grid grid-cols-7 pb-0.5">
          <span
            v-for="wd in weekdays"
            :key="wd"
            class="flex h-7 items-center justify-center text-[11px] font-medium text-gray-400 dark:text-gray-500"
          >
            {{ wd }}
          </span>
        </div>

        <div v-for="(week, wi) in weeks" :key="wi" class="grid grid-cols-7">
          <button
            v-for="cell in week"
            :key="cell.iso"
            type="button"
            class="flex h-11 items-center justify-center rounded-full text-sm tabular-nums transition-colors"
            :class="cellClass(cell)"
            :disabled="cell.disabled"
            @click="pick(cell)"
          >
            {{ cell.day }}
          </button>
        </div>

        <button
          v-if="clearable && modelValue"
          type="button"
          class="mt-2 w-full rounded-lg py-1.5 text-sm font-medium text-[#0a84ff] transition-colors hover:bg-gray-50 dark:hover:bg-gray-800"
          @click="clear"
        >
          {{ t("picker.clear") }}
        </button>
      </div>
    </Transition>
  </Teleport>
</template>