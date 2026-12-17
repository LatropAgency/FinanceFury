/**
 * Quote-proxy routing tests — VITE_PROXY_URL validation only (no network).
 *
 * proxy.ts reads the env var at module load, so each case stubs the value and
 * re-imports the module with a fresh registry.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

async function loadProxy(value: string | undefined): Promise<typeof import("../proxy")> {
  vi.resetModules();
  if (value === undefined) {
    vi.stubEnv("VITE_PROXY_URL", "");
  } else {
    vi.stubEnv("VITE_PROXY_URL", value);
  }
  return await import("../proxy");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("PROXY_URL validation", () => {
  it("accepts a same-origin prefix (vite dev /quotes routes)", async () => {
    const p = await loadProxy("/quotes");
    expect(p.PROXY_URL).toBe("/quotes");
    expect(p.hasQuoteProxy()).toBe(true);
    expect(p.proxyUrl("moex", "/engines/stock")).toBe("/quotes/moex/engines/stock");
    expect(p.proxyUrl("cbr", "scripts/XML_daily.asp")).toBe("/quotes/cbr/scripts/XML_daily.asp");
  });

  it("normalizes trailing slashes off a prefix", async () => {
    const p = await loadProxy("/quotes///");
    expect(p.PROXY_URL).toBe("/quotes");
  });

  it("rejects protocol-relative values into direct fetches", async () => {
    const p = await loadProxy("//evil.example.com");
    expect(p.PROXY_URL).toBe("");
    expect(p.hasQuoteProxy()).toBe(false);
  });

  it("keeps absolute URLs with path prefixes intact", async () => {
    const p = await loadProxy("http://localhost:8787");
    expect(p.PROXY_URL).toBe("http://localhost:8787");
    expect(p.proxyUrl("moex", "/engines/x")).toBe("http://localhost:8787/moex/engines/x");

    const q = await loadProxy("https://proxy.example.com/base/");
    expect(q.PROXY_URL).toBe("https://proxy.example.com/base");
  });

  it("falls back to direct fetches for schemeless or invalid values", async () => {
    expect((await loadProxy("proxy.example.com")).PROXY_URL).toBe("");
    expect((await loadProxy("ftp://proxy.example.com")).PROXY_URL).toBe("");
  });

  it("falls back to direct fetches when unset", async () => {
    const p = await loadProxy(undefined);
    expect(p.PROXY_URL).toBe("");
    expect(p.hasQuoteProxy()).toBe(false);
  });
});