import "fake-indexeddb/auto";
import { vi } from "vitest";

// Node test env has no DOM. Modules touched at IMPORT time (i18n reads
// localStorage) or at store instantiation (ui store uses window.matchMedia)
// need these stubs before any test module imports them.
const ls = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => ls.get(k) ?? null,
  setItem: (k: string, v: string) => void ls.set(k, String(v)),
  removeItem: (k: string) => void ls.delete(k),
});
vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener: () => {} }) });