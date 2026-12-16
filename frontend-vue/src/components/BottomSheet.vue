<script setup lang="ts">
/** Draggable bottom sheet with two detents: fully expanded (default) and a
 * partially hidden "peek" that leaves only the grabber + title on screen.
 * Drag the header down to hide, up to restore. Once the panel is almost fully
 * down (past the peek detent) it slides off-screen and closes, like a native
 * mobile sheet. Tapping the header toggles between the detents.
 * Backdrop tap / Esc close with the same slide-out. */
import { nextTick, onBeforeUnmount, ref, watch } from "vue";

const props = withDefaults(
  defineProps<{
    opened: boolean;
    /** Detent the sheet opens at (true = fully expanded). */
    expanded?: boolean;
    /** Centered header title; the grabber always renders. */
    title?: string;
    /** Optional subtitle under the title. */
    subtitle?: string;
  }>(),
  { expanded: true, title: "", subtitle: "" },
);

const emit = defineEmits<{ close: [] }>();

const panelRef = ref<HTMLElement | null>(null);
const dragging = ref(false);
/** True while the panel is sliding off-screen after a dismiss. */
const closing = ref(false);
const translate = ref(0);
/** How far the panel travels down at the peek detent (panel height - header). */
const peekPx = ref(0);

/** Rendered height of the header block (grabber pill + title/subtitle). */
const HEADER_H = 58;

let startY = 0;
let startTranslate = 0;
let lastY = 0;
let lastT = 0;
/** Smoothed pointer velocity in px/ms; positive = dragging down. */
let velocity = 0;
let dragDistance = 0;
/** Pending slide-out -> close timer (see dismiss()). */
let closeTimer = 0;

function measure(): void {
  const el = panelRef.value;
  if (!el) return;
  peekPx.value = Math.max(0, el.offsetHeight - HEADER_H);
}

function snapTo(target: number): void {
  translate.value = Math.max(0, target);
}

watch(
  () => props.opened,
  async (opened) => {
    if (!opened) {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
      // A dismiss may still be mid-slide-out when the parent hides the sheet:
      // drop the pending close so it cannot fire against a hidden sheet.
      window.clearTimeout(closeTimer);
      closing.value = false;
      return;
    }
    // Lock background scroll while the sheet covers the screen.
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    closing.value = false;
    window.clearTimeout(closeTimer);
    await nextTick();
    // Start off-screen so the snap below animates as a slide-in.
    translate.value = panelRef.value?.offsetHeight ?? 0;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        measure();
        snapTo(props.expanded ? 0 : peekPx.value);
      });
    });
  },
);

function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") dismiss();
}

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  window.clearTimeout(closeTimer);
  document.body.style.overflow = "";
});

function onPointerDown(e: PointerEvent): void {
  if (closing.value) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  dragging.value = true;
  dragDistance = 0;
  startY = e.clientY;
  startTranslate = translate.value;
  lastY = e.clientY;
  lastT = performance.now();
  velocity = 0;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onPointerMove(e: PointerEvent): void {
  if (!dragging.value || closing.value) return;
  const now = performance.now();
  const dt = now - lastT;
  if (dt > 0) {
    velocity = 0.75 * velocity + 0.25 * ((e.clientY - lastY) / dt);
    lastY = e.clientY;
    lastT = now;
  }
  const delta = e.clientY - startY;
  dragDistance = Math.max(dragDistance, Math.abs(delta));
  // Rubber-band past the detents; below the peek this is the dismiss zone.
  const ceiling = peekPx.value + 72;
  let target = startTranslate + delta;
  if (target < 0) target *= 0.25;
  else if (target > ceiling) target = ceiling + (target - ceiling) * 0.25;
  translate.value = target;
}

/** Slide the panel fully off-screen, then tell the parent to hide the sheet. */
function dismiss(): void {
  if (closing.value) return;
  closing.value = true;
  translate.value = (panelRef.value?.offsetHeight ?? 0) + 24;
  closeTimer = window.setTimeout(() => emit("close"), 300);
}

function onPointerUp(): void {
  if (!dragging.value) return;
  dragging.value = false;
  // A dismiss may already be sliding the panel out (e.g. Escape during a drag).
  if (closing.value) return;
  const peek = peekPx.value;
  const moved = translate.value;
  const startedAtPeek = startTranslate >= peek - 8;
  const downFlick = velocity > 0.45;
  const upFlick = velocity < -0.45;
  if (upFlick) snapTo(0);
  // Almost fully down (past the peek detent): hide like a native sheet.
  else if (moved >= peek + 28) dismiss();
  else if (downFlick) {
    // A downward flick hides the sheet once it is at/past the peek detent,
    // otherwise it just collapses to the peek.
    if (moved >= peek) dismiss();
    else snapTo(peek);
  }
  // Dragging further down while already sitting at the peek detent hides the
  // sheet instead of sticking there.
  else if (startedAtPeek && moved >= peek + 12) dismiss();
  else snapTo(moved > peek / 2 ? peek : 0);
}

/** A tap (not a drag) on the header toggles the detents. */
function onHeaderClick(): void {
  if (closing.value || dragDistance > 6) return;
  snapTo(translate.value > peekPx.value / 2 ? 0 : peekPx.value);
}
</script>

<template>
  <Teleport to="body">
    <template v-if="opened">
      <div
        class="sheet-backdrop"
        :class="{ 'sheet-backdrop-fading': closing }"
        @click="dismiss()"
      />
      <div
        ref="panelRef"
        class="sheet-panel"
        :class="{ 'sheet-dragging': dragging }"
        :style="{ transform: `translateY(${translate}px)` }"
        role="dialog"
        aria-modal="true"
      >
        <div
          class="sheet-header"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @click="onHeaderClick"
        >
          <div class="sheet-grabber" />
          <h2 v-if="title" class="sheet-title">{{ title }}</h2>
          <p v-if="subtitle" class="sheet-subtitle">{{ subtitle }}</p>
        </div>
        <div class="sheet-body">
          <slot />
        </div>
      </div>
    </template>
  </Teleport>
</template>