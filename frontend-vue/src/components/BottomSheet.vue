<script setup lang="ts">
/** Draggable bottom sheet: drag the header down to close, like a native
 * mobile sheet. A pull past ~35% of the panel (or a decisive downward flick)
 * slides it off-screen and closes; a shorter pull springs back to fully open.
 * There is no sticky "peek" detent — the sheet is either open or closed.
 * Backdrop tap / Esc close with the same slide-out.
 *
 * On md+ viewports the SAME popup renders as a centered modal dialog instead:
 * no grabber, no drag — fade/scale in and out, backdrop/Esc close. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";

const props = withDefaults(
  defineProps<{
    opened: boolean;
    /** Centered header title. */
    title?: string;
    /** Optional subtitle under the title. */
    subtitle?: string;
  }>(),
  { title: "", subtitle: "" },
);

const emit = defineEmits<{ close: [] }>();

/** Desktop presentation (Tailwind md, matching the .k-fab breakpoint). */
const mq = window.matchMedia("(min-width: 768px)");
const isDesktop = ref(mq.matches);
function onMqChange(e: MediaQueryListEvent): void {
  isDesktop.value = e.matches;
  if (!props.opened) return;
  if (e.matches) {
    // Desktop: the dialog is center-positioned; the translate value is unused.
    translate.value = 0;
    return;
  }
  // Back to mobile: cache the resting height (drag thresholds read it) and
  // hand an in-flight dismiss back to the slide-out path.
  panelH.value = panelRef.value?.offsetHeight ?? 0;
  translate.value = closing.value ? panelH.value + 24 : 0;
}
onMounted(() => mq.addEventListener("change", onMqChange));

const panelRef = ref<HTMLElement | null>(null);
/** Dialog label reference — set only when a title is rendered. */
const titleId = useId();
/** Element focused before opening; restored on close (dialog a11y). */
let prevFocus: HTMLElement | null = null;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const dragging = ref(false);
/** True while the panel is sliding off-screen after a dismiss. */
const closing = ref(false);
const translate = ref(0);
/** Resting panel height, cached on open (drag thresholds + dismiss travel). */
const panelH = ref(0);

/** Desktop dialogs are center-positioned via transform; mobile slides. */
const panelTransform = computed(() =>
  isDesktop.value ? "translate(-50%, -50%)" : `translateY(${translate.value}px)`,
);

let startY = 0;
let startTranslate = 0;
let lastY = 0;
let lastT = 0;
/** Smoothed pointer velocity in px/ms; positive = dragging down. */
let velocity = 0;
/** Pending slide-out -> close timer (see dismiss()). */
let closeTimer = 0;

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
      if (prevFocus?.isConnected) prevFocus.focus();
      prevFocus = null;
      return;
    }
    // Lock background scroll while the sheet covers the screen.
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    closing.value = false;
    window.clearTimeout(closeTimer);
    prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    await nextTick();
    // Move focus into the dialog so keyboard/SR users land inside it.
    panelRef.value?.focus();
    if (isDesktop.value) {
      // Dialog presentation: centered in place; the CSS fade/scale animation
      // handles the entrance — no slide-in translate to set up.
      translate.value = 0;
      return;
    }
    // Start off-screen so the snap below animates as a slide-in.
    panelH.value = panelRef.value?.offsetHeight ?? 0;
    translate.value = panelH.value;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => snapTo(0));
    });
  },
);

function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    dismiss();
    return;
  }
  if (e.key !== "Tab" || !panelRef.value) return;
  // Trap Tab inside the dialog panel.
  const focusables = Array.from(panelRef.value.querySelectorAll<HTMLElement>(FOCUSABLE));
  const active = document.activeElement;
  if (focusables.length === 0) {
    e.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!panelRef.value.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && (active === first || active === panelRef.value)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

onBeforeUnmount(() => {
  mq.removeEventListener("change", onMqChange);
  window.removeEventListener("keydown", onKey);
  window.clearTimeout(closeTimer);
  document.body.style.overflow = "";
});

function onPointerDown(e: PointerEvent): void {
  if (isDesktop.value) return;
  if (closing.value) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  dragging.value = true;
  startY = e.clientY;
  startTranslate = translate.value;
  lastY = e.clientY;
  lastT = performance.now();
  velocity = 0;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onPointerMove(e: PointerEvent): void {
  if (isDesktop.value || !dragging.value || closing.value) return;
  const now = performance.now();
  const dt = now - lastT;
  if (dt > 0) {
    velocity = 0.75 * velocity + 0.25 * ((e.clientY - lastY) / dt);
    lastY = e.clientY;
    lastT = now;
  }
  const delta = e.clientY - startY;
  // Rubber-band past half the panel: the panel keeps tracking the finger but
  // resists, signalling "release here to close".
  const ceiling = panelH.value * 0.5;
  let target = startTranslate + delta;
  if (target < 0) target *= 0.25;
  else if (target > ceiling) target = ceiling + (target - ceiling) * 0.25;
  translate.value = target;
}

/** Slide the panel fully off-screen, then tell the parent to hide the sheet.
 * On desktop the dialog instead fades out in place (the closing class drives
 * the opacity/scale transition). */
function dismiss(): void {
  if (closing.value) return;
  closing.value = true;
  if (!isDesktop.value) {
    translate.value = (panelRef.value?.offsetHeight ?? 0) + 24;
  }
  closeTimer = window.setTimeout(() => emit("close"), isDesktop.value ? 200 : 300);
}

function onPointerUp(): void {
  if (isDesktop.value || !dragging.value) return;
  dragging.value = false;
  // A dismiss may already be sliding the panel out (e.g. Escape during a drag).
  if (closing.value) return;
  const moved = translate.value;
  const downFlick = velocity > 0.45;
  const upFlick = velocity < -0.45;
  if (upFlick) {
    snapTo(0);
  }
  // Pulled far down (or flicked decisively): slide off-screen and close.
  else if (moved >= panelH.value * 0.35 || (downFlick && moved >= 60)) dismiss();
  // Not pulled far enough: spring back to fully open — no sticky detent.
  else snapTo(0);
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
        :class="{
          'sheet-dragging': dragging,
          'sheet-panel-dialog': isDesktop,
          'sheet-panel-fading': closing && isDesktop,
        }"
        :style="{ transform: panelTransform }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="title ? titleId : undefined"
        tabindex="-1"
      >
        <div
          class="sheet-header"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <div class="sheet-grabber" />
          <h2 v-if="title" :id="titleId" class="sheet-title">{{ title }}</h2>
          <p v-if="subtitle" class="sheet-subtitle">{{ subtitle }}</p>
        </div>
        <div class="sheet-body">
          <slot />
        </div>
      </div>
    </template>
  </Teleport>
</template>