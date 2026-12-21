/**
 * UI state: dark mode (system + manual override) and locale.
 * Ported shape will grow in P4 with the rest of the RTK uiSlice surface.
 */
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { getStoredLocale, i18n, persistLocale, type Locale } from "@/i18n";
import { persistedRef } from "@/utils/prefs";
import { todayIso } from "@/utils/dates";

export type ThemeMode = "system" | "light" | "dark";

/** Intl locale tag per app locale (display-only; storage stays locale-free). */
export const LOCALE_TAGS: Record<Locale, string> = {
  ru: "ru-RU",
  en: "en-US",
};

const THEME_STORAGE_KEY = "capital.themeMode";

function storedThemeMode(): ThemeMode {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
}

export const useUiStore = defineStore("ui", () => {
  const themeMode = ref<ThemeMode>(storedThemeMode());
  const locale = ref<Locale>(getStoredLocale());
  const dark = ref(false);

  const media = window.matchMedia("(prefers-color-scheme: dark)");

  function applyTheme(): void {
    dark.value = themeMode.value === "dark" || (themeMode.value === "system" && media.matches);
    document.documentElement.classList.toggle("dark", dark.value);
    // PWA chrome tint follows the actual canvas: Konsta paints html black in
    // dark mode, and light mode's transparent body shows the white default.
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark.value ? "#000000" : "#ffffff");
  }

  function initTheme(): void {
    applyTheme();
    document.documentElement.lang = locale.value;
    media.addEventListener("change", () => {
      if (themeMode.value === "system") applyTheme();
    });
  }

  function setThemeMode(mode: ThemeMode): void {
    themeMode.value = mode;
    localStorage.setItem(THEME_STORAGE_KEY, mode);
    applyTheme();
  }

  function toggleDark(): void {
    setThemeMode(dark.value ? "light" : "dark");
  }

  function setLocaleValue(value: Locale): void {
    locale.value = value;
    persistLocale(value);
    // Sync the vue-i18n composer so the switch applies instantly,
    // without waiting for a reload to re-read the stored locale.
    i18n.global.locale.value = value;
    document.documentElement.lang = value;
  }

  // --- global view filters (replaces React uiSlice view state) --------------
  /** Valuation date — defaults to today, deliberately NOT persisted. */
  const asOf = ref<string>(todayIso());
  /** Display currency for every amount — persisted (React defaulted per view). */
  const displayCurrency = persistedRef<string>("ui.displayCurrency", "RUB");
  /** Privacy: replace every amount with a mask (format/money.ts reads it). */
  const hideAmounts = persistedRef<boolean>("ui.hideAmounts", false);
  /** Desktop content width: false = centered 46rem column, true = full width. */
  const fullWidth = persistedRef<boolean>("ui.fullWidth", false);
  /** Desktop sidebar collapsed to an icon rail (burger toggle in App.vue). */
  const sidebarCollapsed = persistedRef<boolean>("ui.sidebarCollapsed", false);
  const localeTag = computed(() => LOCALE_TAGS[locale.value]);

  function setAsOf(value: string): void {
    asOf.value = value || todayIso();
  }

  function resetAsOf(): void {
    asOf.value = todayIso();
  }

  function setDisplayCurrency(value: string): void {
    displayCurrency.value = value.trim().toUpperCase() || "RUB";
  }

  watch(themeMode, applyTheme);

  return {
    themeMode,
    locale,
    dark,
    initTheme,
    setThemeMode,
    toggleDark,
    setLocaleValue,
    asOf,
    displayCurrency,
    hideAmounts,
    fullWidth,
    sidebarCollapsed,
    localeTag,
    setAsOf,
    resetAsOf,
    setDisplayCurrency,
  };
});