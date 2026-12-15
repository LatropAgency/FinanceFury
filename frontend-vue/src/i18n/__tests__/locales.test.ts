import { describe, it, expect } from "vitest";
import ru from "../locales/ru";
import en from "../locales/en";

function keyPaths(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "object" && value !== null
      ? keyPaths(value as Record<string, unknown>, path)
      : [path];
  });
}

describe("locale parity", () => {
  it("ru and en define exactly the same keys", () => {
    const ruKeys = keyPaths(ru).sort();
    const enKeys = keyPaths(en).sort();
    expect(ruKeys).toEqual(enKeys);
  });

  it("every message is a non-empty string", () => {
    for (const locale of [ru, en]) {
      for (const path of keyPaths(locale)) {
        const value = path
          .split(".")
          .reduce<unknown>((acc, k) => (acc as Record<string, unknown>)[k], locale);
        expect(typeof value, path).toBe("string");
        expect((value as string).length, path).toBeGreaterThan(0);
      }
    }
  });
});