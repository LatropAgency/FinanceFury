/**
 * UI state: dark mode (system + manual override) and locale.
 * Ported shape will grow in P4 with the rest of the RTK uiSlice surface.
 */
import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { getStoredLocale, persistLocale, type Locale } from "@/i18n";

export type ThemeMode = "system" | "light" | "dark";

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
  }

  function initTheme(): void {
    applyTheme();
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
  }

  watch(themeMode, applyTheme);

  return { themeMode, locale, dark, initTheme, setThemeMode, toggleDark, setLocaleValue };
});