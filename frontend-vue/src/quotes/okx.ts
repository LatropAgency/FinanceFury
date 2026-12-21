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

// --- daily candle history (price backfill) ---

export interface OkxCandle {
  /** ISO date (YYYY-MM-DD, UTC — 1D-bar timestamps are UTC midnight). */
  date: string;
  /** Daily close, decimal string > 0. */
  close: string;
}

interface OkxCandlesJson {
  code?: string;
  msg?: string;
  /** [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm], newest-first. */
  data?: string[][];
}

/** Rows per request — history-candles caps at 100. */
export const OKX_CANDLE_LIMIT = 100;
const DAY_MS = 86_400_000;

/**
 * Pure parser for one history-candles page. Throws on a non-"0" API code
 * (mirrors parseOkxTicker); rows outside `[fromMs, ∞)` are skipped (the page may
 * extend past the window start on the final page). `oldestTs` is the oldest
 * timestamp in the batch (drives `before` pagination), null when no usable row.
 */
export function parseOkxCandles(json: OkxCandlesJson, fromMs: number): {
  candles: OkxCandle[];
  oldestTs: number | null;
} {
  if (json.code !== "0") {
    throw new Error(`OKX ${json.code ?? "?"}: ${json.msg ?? "unknown error"}`);
  }
  const candles: OkxCandle[] = [];
  let oldestTs: number | null = null;
  for (const row of json.data ?? []) {
    const ts = Number(row[0]);
    if (!Number.isFinite(ts)) continue;
    if (oldestTs === null || ts < oldestTs) oldestTs = ts;
    if (ts < fromMs) continue; // before the requested window
    const close = Number(row[4]);
    if (!Number.isFinite(close) || close <= 0) continue;
    candles.push({ date: new Date(ts).toISOString().slice(0, 10), close: String(close) });
  }
  return { candles, oldestTs };
}

/**
 * Fetch 1D candles for `instId` from `from` to `till` (inclusive), paging 100
 * rows per request. OKX's cursor params are inverted from intuition (verified
 * against the live API): `before` is the exclusive LOWER bound (returns ts >
 * before) and `after` is the exclusive UPPER bound (returns ts < after), rows
 * newest-first. So `before` stays pinned at the window start while the `after`
 * upper bound walks backwards via each page's oldest timestamp. Direct first
 * (publicly trusted cert), proxy fallback on failure — same routing as
 * fetchOkxQuote. Never throws — failures land in `error` (partial candles
 * still returned).
 */
export async function fetchOkxCandles(
  instId: string,
  from: string,
  till: string,
): Promise<{ candles: OkxCandle[]; error: string | null }> {
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const tillMs = Date.parse(`${till}T00:00:00Z`);
  const candles: OkxCandle[] = [];
  const lower = fromMs - 1; // exclusive lower bound — includes the `from` candle
  let upper = tillMs + DAY_MS; // exclusive upper bound — includes the `till` candle
  for (;;) {
    const query =
      `/v5/market/history-candles?instId=${encodeURIComponent(instId)}&bar=1D` +
      `&before=${lower}&after=${upper}&limit=${OKX_CANDLE_LIMIT}`;
    const urls = [`${BASE}${query}`];
    if (hasQuoteProxy()) urls.push(proxyUrl("okx", `/api${query}`));

    let json: OkxCandlesJson | null = null;
    let lastError: unknown = null;
    let fetched = false;
    for (const url of urls) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        json = (await res.json()) as OkxCandlesJson;
        // API-level errors are definitive — proxying would not recover them.
        if (json.code !== undefined && json.code !== "0") {
          return { candles, error: `OKX ${instId}: ${json.code}: ${json.msg ?? "unknown error"}` };
        }
        fetched = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!fetched || json === null) {
      return {
        candles,
        error: `OKX ${instId}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      };
    }

    let batch: ReturnType<typeof parseOkxCandles>;
    try {
      batch = parseOkxCandles(json, fromMs);
    } catch (err) {
      // 200 JSON without a usable code (malformed/block payload) — the parser
      // throws; same definitive-failure class as a non-"0" code.
      return { candles, error: `OKX ${instId}: ${err instanceof Error ? err.message : String(err)}` };
    }
    candles.push(...batch.candles);
    const rows = json.data ?? [];
    // Stop on the last page, or once the batch reaches the window start (every
    // remaining page would be entirely pre-`from`).
    if (rows.length < OKX_CANDLE_LIMIT || batch.oldestTs === null || batch.oldestTs <= fromMs) break;
    upper = batch.oldestTs; // page further back (exclusive upper bound)
  }
  return { candles, error: null };
}