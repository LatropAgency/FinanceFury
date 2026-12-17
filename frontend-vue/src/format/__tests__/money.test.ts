import { describe, it, expect, beforeEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { AMOUNT_MASK, formatAmount, formatCompactNumber, formatMoney, formatMoneyOrNull } from "../money";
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
    expect(formatMoneyOrNull("1234.5", "RUB", "ru-RU")).toBe(AMOUNT_MASK);
    // null stays an em-dash (there is no amount to hide)
    expect(formatMoneyOrNull(null, "RUB", "ru-RU")).toBe("—");
  });

  it("percent-style formatAmount stays visible (yields are not amounts)", () => {
    const ui = useUiStore();
    ui.hideAmounts = true;
    expect(formatAmount("12.34", "ru-RU")).toBe("12,34");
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