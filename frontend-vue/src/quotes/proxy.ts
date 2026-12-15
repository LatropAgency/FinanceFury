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

/**
 * Validated base URL; `""` when unset or invalid — every consumer gates on this.
 * Validation matters: a value without a scheme (e.g. `proxy.example.com`) would
 * resolve as a relative URL against the page origin and 404 silently.
 */
export const PROXY_URL: string = (() => {
  const trimmed = typeof RAW === "string" ? RAW.trim() : "";
  if (trimmed === "") return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("non-http scheme");
    // origin drops userinfo, and pathname drops search/hash — a valid-but-lossy
    // value (e.g. https://host/base?token=x) would 401/404 silently at runtime,
    // so warn instead of swallowing the difference.
    if (u.username || u.password || u.search || u.hash) {
      console.warn(`[quotes] VITE_PROXY_URL "${trimmed}" — userinfo/query/fragment are dropped (use the plain origin+path)`);
    }
    // Keep any path prefix; normalize away trailing slashes.
    return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
  } catch {
    console.warn(`[quotes] VITE_PROXY_URL "${trimmed}" is not a valid http(s) URL — using direct fetches`);
    return "";
  }
})();

export function hasQuoteProxy(): boolean {
  return PROXY_URL !== "";
}

/** `${PROXY_URL}/${source}${path}` — passthrough routes on the proxy server. */
export function proxyUrl(source: "moex" | "okx" | "cbr", path: string): string {
  return `${PROXY_URL}/${source}${path.startsWith("/") ? path : `/${path}`}`;
}