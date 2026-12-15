import { createI18n, type Composer } from "vue-i18n";
import ru from "./locales/ru";
import en from "./locales/en";

export const LOCALES = ["ru", "en"] as const;
export type Locale = (typeof LOCALES)[number];

const LOCALE_STORAGE_KEY = "capital.locale";

/** Russian is the default; no browser-language detection (product decision). */
export function getStoredLocale(): Locale {
  const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
  return stored === "en" ? "en" : "ru";
}

export function persistLocale(locale: Locale): void {
  localStorage.setItem(LOCALE_STORAGE_KEY, locale);
}

export const i18n = createI18n({
  legacy: false,
  locale: getStoredLocale(),
  fallbackLocale: "ru",
  messages: { ru, en },
});

export function setLocale(locale: Locale, global: Composer): void {
  global.locale.value = locale;
  persistLocale(locale);
}