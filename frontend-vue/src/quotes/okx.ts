/**
 * OKX spot ticker client — direct browser fetch (OKX echoes CORS origins,
 * verified empirically), falling back to the quote proxy when `VITE_PROXY_URL`
 * is set and a direct attempt fails (regional blocks). One request per
 * instrument (`/v5/market/ticker?instId=`) so failures are per-ticker; the
 * engine loops sequentially with progress. instId format matches the app's
 * crypto tickers: `${COIN}-USDT`.
 */

import { hasQuoteProxy, proxyUrl } from "./proxy";

const BASE = "https://www.okx.com/api";
const TIMEOUT_MS = 10_000;

export interface OkxQuote {
  /** instId, e.g. BTC-USDT. */
  ticker: string;
  /** Last-traded price string from OKX (> 0). */
  price: string;
}

interface OkxTickerJson {
  code?: string;
  msg?: string;
  data?: Array<{ instId?: string; last?: string }>;
}

/** Pure parser — throws on non-"0" code, returns null when no usable price. */
export function parseOkxTicker(json: OkxTickerJson): string | null {
  if (json.code !== "0") {
    throw new Error(`OKX ${json.code ?? "?"}: ${json.msg ?? "unknown error"}`);
  }
  const last = json.data?.[0]?.last;
  if (typeof last !== "string" || last === "") return null;
  const n = Number(last);
  if (!Number.isFinite(n) || n <= 0) return null;
  return last;
}

/** Fetch one instrument. Never throws — failures land in `error`. */
export async function fetchOkxQuote(instId: string): Promise<{ quote: OkxQuote | null; error: string | null }> {
  const query = `/v5/market/ticker?instId=${encodeURIComponent(instId)}`;
  // Direct first (publicly trusted cert); proxy fallback covers regional blocks
  // without changing the happy path. The proxy routes map 1:1 to www.okx.com,
  // so the /api prefix is part of the forwarded path.
  const urls = [`${BASE}${query}`];
  if (hasQuoteProxy()) urls.push(proxyUrl("okx", `/api${query}`));

  let lastError: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as OkxTickerJson;
      // API-level errors (rate limit, bad instId) are definitive — retrying via
      // the proxy would double worst-case latency and mask the real message.
      // A missing code falls through to the parser, which throws on malformed
      // payloads (possibly a regional block page) — that DOES retry.
      if (json.code !== undefined && json.code !== "0") {
        return { quote: null, error: `OKX ${instId}: ${json.code}: ${json.msg ?? "unknown error"}` };
      }
      const price = parseOkxTicker(json);
      return { quote: price === null ? null : { ticker: instId, price }, error: null };
    } catch (err) {
      lastError = err;
    }
  }
  return {
    quote: null,
    error: `OKX ${instId}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  };
}