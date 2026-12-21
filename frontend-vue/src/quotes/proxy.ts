/**
 * Quote proxy routing — mirrors the legacy live-serverless-frontend pattern.
 *
 * When a proxy URL is set, requests are routed through the tiny
 * self-hosted passthrough proxy (see /quote-proxy) so MOEX works on devices
 * that don't trust its Russian Trusted Root CA. When unset, fetches go
 * direct (the historical behavior — fine on devices that trust the chain).
 *
 * Sources, in precedence order:
 * - `VITE_PROXY_DISABLED=1` (build-time env kill-switch) — forces direct
 *   fetches over everything below, for devices that trust the Russian chain;
 * - the runtime disable flag (Settings → Advanced switch, Dexie meta) — the
 *   per-device equivalent of the kill-switch for a deployed PWA;
 * - a runtime URL persisted in Dexie meta (Settings → Advanced), which wins
 *   over the build-time value when set — so a deployed PWA can point at any
 *   proxy without a rebuild;
 * - `VITE_PROXY_URL` (build-time env, `PROXY_URL` below).
 *
 * The proxy is a passthrough: it returns the raw upstream body, so the
 * moex/okx parsers here stay untouched — only the URL changes.
 */

import { ref } from "vue";
import { getMeta, setMeta } from "@core/db/schema";

/** Dexie meta key holding the runtime proxy URL ("" = unset → build-time env). */
export const PROXY_META_KEY = "quoteProxyUrl";

/** Dexie meta key holding the runtime disable flag ("1" = direct fetches). */
export const PROXY_DISABLED_META_KEY = "quoteProxyDisabled";

/**
 * Pure validation — `""` when unset or invalid, every consumer gates on this.
 * Two accepted forms:
 * - absolute `http(s)://host[:port][/prefix]` — the standalone quote-proxy;
 * - a leading-slash prefix (e.g. `/quotes`) — same-origin routing that only
 *   works where the serving origin proxies it (the vite dev config routes
 *   `/quotes/moex|okx|cbr` upstream). Deployments must use an absolute URL.
 * A bare host without a scheme (e.g. `proxy.example.com`) is rejected: it
 * would resolve as a relative URL and 404 silently. `label` only names the
 * source in console warnings (env var vs runtime setting).
 */
export function normalizeProxyUrl(raw: string | undefined, label = "VITE_PROXY_URL"): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed === "") return "";
  if (trimmed.startsWith("/")) {
    // Protocol-relative ("//host") would silently target another origin —
    // reject it into the direct-fetch fallback instead.
    if (trimmed.startsWith("//")) {
      console.warn(`[quotes] ${label} "${trimmed}" is protocol-relative — using direct fetches`);
      return "";
    }
    // A prefix only works where the serving origin routes it (vite dev).
    // Flag it in production bundles, where a same-origin /quotes/* route
    // typically doesn't exist and moex/okx/cbr fetches are proxy-exclusive.
    if (import.meta.env.PROD) {
      console.warn(
        `[quotes] ${label} "${trimmed}" is a same-origin prefix — only valid where the serving origin proxies it; deployments must use an absolute URL`,
      );
    }
    return trimmed.replace(/\/+$/, "");
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("non-http scheme");
    // origin drops userinfo, and pathname drops search/hash — a valid-but-lossy
    // value (e.g. https://host/base?token=x) would 401/404 silently at runtime,
    // so warn instead of swallowing the difference.
    if (u.username || u.password || u.search || u.hash) {
      console.warn(`[quotes] ${label} "${trimmed}" — userinfo/query/fragment are dropped (use the plain origin+path)`);
    }
    // Keep any path prefix; normalize away trailing slashes.
    return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
  } catch {
    console.warn(`[quotes] ${label} "${trimmed}" is not a valid http(s) URL — using direct fetches`);
    return "";
  }
}

/** Validated build-time base URL; `""` when unset or invalid. */
export const PROXY_URL: string = normalizeProxyUrl(import.meta.env.VITE_PROXY_URL);

/**
 * Build-time kill-switch: `VITE_PROXY_DISABLED=1` forces direct fetches even
 * when a proxy URL is configured (runtime meta or build env). The proxy is
 * optional by design — direct fetches work wherever the device trusts MOEX's
 * Russian Trusted Root CA and MOEX echoes CORS (verified empirically).
 */
export const PROXY_DISABLED: boolean = import.meta.env.VITE_PROXY_DISABLED === "1";

/**
 * Runtime override (Settings → Advanced). A reactive ref so `hasQuoteProxy()`
 * flips immediately in the UI after the user saves a URL — banners and fetch
 * gating both read through here.
 */
export const runtimeProxy = ref("");

/** Runtime disable flag (Settings → Advanced switch). Reactive, same contract. */
export const runtimeProxyDisabled = ref(false);

/** Boot-time load of the persisted runtime URL + disable flag. Never throws
 * (Dexie errors fall back to the build-time env). */
export async function initRuntimeProxy(): Promise<void> {
  try {
    runtimeProxy.value = normalizeProxyUrl(await getMeta(PROXY_META_KEY), PROXY_META_KEY);
    runtimeProxyDisabled.value = (await getMeta(PROXY_DISABLED_META_KEY)) === "1";
  } catch {
    runtimeProxy.value = "";
    runtimeProxyDisabled.value = false;
  }
}

/** Apply + persist the runtime disable flag; the ref flips only after a
 * successful meta write. Returns the new flag value. */
export async function saveRuntimeProxyDisabled(disabled: boolean): Promise<boolean> {
  await setMeta(PROXY_DISABLED_META_KEY, disabled ? "1" : "");
  runtimeProxyDisabled.value = disabled;
  return disabled;
}

/** Apply + persist a runtime URL; returns the normalized value ("" = invalid/unset). */
export async function saveRuntimeProxyUrl(value: string): Promise<string> {
  const normalized = normalizeProxyUrl(value, PROXY_META_KEY);
  // Persist first: a failed meta write must leave the runtime state untouched.
  await setMeta(PROXY_META_KEY, normalized);
  runtimeProxy.value = normalized;
  return normalized;
}

/** Effective base: build-time kill-switch, then runtime disable flag, then
 * runtime override, then build-time env. */
export function effectiveProxyUrl(): string {
  if (PROXY_DISABLED || runtimeProxyDisabled.value) return "";
  return runtimeProxy.value !== "" ? runtimeProxy.value : PROXY_URL;
}

export function hasQuoteProxy(): boolean {
  return effectiveProxyUrl() !== "";
}

/** `${base}/${source}${path}` — passthrough routes on the proxy server. */
export function proxyUrl(source: "moex" | "okx" | "cbr", path: string): string {
  return `${effectiveProxyUrl()}/${source}${path.startsWith("/") ? path : `/${path}`}`;
}