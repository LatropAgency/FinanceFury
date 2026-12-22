import { describe, it, expect, beforeEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { AMOUNT_MASK, currencySymbol, formatAmount, formatCompactNumber, formatMoney } from "../money";
import { useUiStore } from "@/stores/ui";

// localStorage/window stubs live in test-setup.ts (import-time needs).
beforeEach(() => {
  localStorage.removeItem("ui.hideAmounts");
  setActivePinia(createPinia());
});

describe("formatMoney", () => {
  it("formats normally by default", () => {
    const out = formatMoney("1234.5", "RUB", "ru-RU");
    expect(out).not.toBe(AMOUNT_MASK);
    expect(out).toContain("234");
  });

  it("masks every amount when hideAmounts is on", () => {
    const ui = useUiStore();
    ui.hideAmounts = true;
    expect(formatMoney("1234.5", "RUB", "ru-RU")).toBe(AMOUNT_MASK);
  });

  it("percent-style formatAmount stays visible (yields are not amounts)", () => {
    const ui = useUiStore();
    ui.hideAmounts = true;
    expect(formatAmount("12.34", "ru-RU")).toBe("12,34");
  });
});

describe("currency glyphs", () => {
  it("RUB renders the ₽ glyph in both locales (en Intl falls back to the code)", () => {
    expect(formatMoney("1234.5", "RUB", "en-US")).toMatch(/^₽\s*1,234\.50$/);
    expect(formatMoney("1234.5", "RUB", "ru-RU")).toMatch(/₽$/);
    expect(currencySymbol("RUB", "en-US")).toBe("₽");
    expect(currencySymbol("RUB", "ru-RU")).toBe("₽");
  });

  it("USD keeps its symbol and locale-native layouts", () => {
    expect(formatMoney("1234.5", "USD", "en-US")).toBe("$1,234.50");
    expect(formatMoney("1234.5", "USD", "ru-RU")).toMatch(/\$$/);
    expect(currencySymbol("USD", "en-US")).toBe("$");
    expect(currencySymbol("USD", "ru-RU")).toBe("$");
  });
});

describe("formatCompactNumber", () => {
  it("masks chart axis numbers in privacy mode", () => {
    expect(formatCompactNumber(123456, "ru-RU")).not.toBe(AMOUNT_MASK);
    const ui = useUiStore();
    ui.hideAmounts = true;
    expect(formatCompactNumber(123456, "ru-RU")).toBe(AMOUNT_MASK);
  });
});