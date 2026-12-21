/**
 * Quote-proxy routing tests — VITE_PROXY_URL validation only (no network).
 *
 * proxy.ts reads the env var at module load, so each case stubs the value and
 * re-imports the module with a fresh registry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@core/db/schema";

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

describe("runtime proxy override (Settings → Advanced)", () => {
  beforeEach(async () => {
    await db.meta.clear();
  });

  it("runtime URL wins over build-time and drives routing", async () => {
    const p = await loadProxy("https://build.example.com");
    const normalized = await p.saveRuntimeProxyUrl("https://runtime.example.com/base/");
    expect(normalized).toBe("https://runtime.example.com/base");
    expect(p.hasQuoteProxy()).toBe(true);
    expect(p.proxyUrl("moex", "/engines/x")).toBe("https://runtime.example.com/base/moex/engines/x");
  });

  it("invalid runtime input falls back to the build-time URL", async () => {
    const p = await loadProxy("https://build.example.com");
    expect(await p.saveRuntimeProxyUrl("proxy.example.com")).toBe("");
    expect(p.hasQuoteProxy()).toBe(true);
    expect(p.proxyUrl("okx", "/api/v5/x")).toBe("https://build.example.com/okx/api/v5/x");
  });

  it("empty runtime input falls back to the build-time URL", async () => {
    const p = await loadProxy("https://build.example.com");
    await p.saveRuntimeProxyUrl("https://runtime.example.com");
    expect(await p.saveRuntimeProxyUrl("  ")).toBe("");
    expect(p.proxyUrl("cbr", "x")).toBe("https://build.example.com/cbr/x");
  });

  it("initRuntimeProxyUrl loads the persisted URL at boot", async () => {
    const first = await loadProxy("");
    await first.saveRuntimeProxyUrl("https://rt.example.com");
    vi.resetModules();
    const fresh = await import("../proxy");
    expect(fresh.hasQuoteProxy()).toBe(false); // module state starts empty
    await fresh.initRuntimeProxyUrl();
    expect(fresh.hasQuoteProxy()).toBe(true);
    expect(fresh.proxyUrl("moex", "/engines/x")).toBe("https://rt.example.com/moex/engines/x");
  });
});