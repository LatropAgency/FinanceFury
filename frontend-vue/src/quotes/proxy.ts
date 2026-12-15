/**
 * Quote proxy routing — mirrors the legacy live-serverless-frontend pattern.
 *
 * When `VITE_PROXY_URL` is set, requests are routed through the tiny
 * self-hosted passthrough proxy (see /quote-proxy) so MOEX works on devices
 * that don't trust its Russian Trusted Root CA. When it's unset, fetches go
 * direct (the historical behavior — fine on devices that trust the chain).
 *
 * The proxy is a passthrough: it returns the raw upstream body, so the
 * moex/okx parsers here stay untouched — only the URL changes.
 */

const RAW = import.meta.env.VITE_PROXY_URL;

/** Trimmed base URL; `""` when unset — every consumer gates on this. */
export const PROXY_URL: string = typeof RAW === "string" ? RAW.trim().replace(/\/+$/, "") : "";

export function hasQuoteProxy(): boolean {
  return PROXY_URL !== "";
}

/** `${PROXY_URL}/${source}${path}` — passthrough routes on the proxy server. */
export function proxyUrl(source: "moex" | "okx" | "cbr", path: string): string {
  return `${PROXY_URL}/${source}${path.startsWith("/") ? path : `/${path}`}`;
}