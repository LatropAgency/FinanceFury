/**
 * MOEX ISS marketdata client — direct browser fetch, or via the quote proxy
 * when `VITE_PROXY_URL` is set. iss.moex.com's cert chain ends at the Russian
 * Trusted Root CA, which browsers don't ship, so direct fetches fail TLS on
 * untrusted devices (iPhone); the proxy (/quote-proxy) fetches server-side and
 * returns the raw body, so parsing below is unchanged. When no proxy is
 * configured, direct fetch works on devices that trust the chain (MOEX echoes
 * Access-Control-Allow-Origin for the Pages origin — verified empirically).
 *
 * Uses the TQBR board marketdata endpoint filtered by `securities=` — one batched
 * request per chunk returns SECID/LAST/LCLOSEPRICE. Quote = last close
 * (LCLOSEPRICE), falling back to LAST for instruments whose close is unavailable.
 * No history, no date windows — current quotes only (plan rev. 4).
 */

import { hasQuoteProxy, proxyUrl } from "./proxy";

const BASE = "https://iss.moex.com/iss";
const TIMEOUT_MS = 10_000;
/** Tickers per request — keeps URL length and response size bounded. */
export const MOEX_CHUNK_SIZE = 50;

/**
 * Date semantics: this endpoint's marketdata block carries no session date
 * (TRADEDATE is not offered — verified against the live API), and per-ticker
 * history requests would break the batch design. Records are therefore
 * stamped `today` by the engine, which matches the storage semantics: a price
 * row means "latest close valid as of this date" for `priceAsOf` resolution,
 * and missing-price detection only triggers when no row exists at all.
 */

export interface MoexQuote {
  /** Uppercased SECID. */
  ticker: string;
  /** Decimal string, > 0. */
  price: string;
}

interface MarketdataJson {
  marketdata?: {
    columns?: string[];
    data?: Array<Array<string | number | null>>;
  };
}

/** Pure parser — column-index based (MOEX column order is per-request). */
export function parseMoexMarketdata(json: MarketdataJson): MoexQuote[] {
  const md = json.marketdata;
  if (!md || !Array.isArray(md.columns) || !Array.isArray(md.data)) return [];
  const iSec = md.columns.indexOf("SECID");
  const iLast = md.columns.indexOf("LAST");
  const iClose = md.columns.indexOf("LCLOSEPRICE");
  if (iSec < 0) return [];
  const out: MoexQuote[] = [];
  for (const row of md.data) {
    const ticker = row[iSec];
    if (typeof ticker !== "string" || ticker === "") continue;
    const close = iClose >= 0 ? row[iClose] : null;
    const last = iLast >= 0 ? row[iLast] : null;
    const price = positiveNumber(close) ?? positiveNumber(last);
    if (price === null) continue; // suspended / no trading yet → no quote
    out.push({ ticker: ticker.toUpperCase(), price });
  }
  return out;
}

function positiveNumber(v: string | number | null): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return String(v);
  return null;
}

export function moexChunkCount(tickerCount: number): number {
  return Math.ceil(tickerCount / MOEX_CHUNK_SIZE);
}

/** Fetch quotes for a chunk of tickers. Never throws — failures land in `errors`. */
export async function fetchMoexChunk(
  tickers: readonly string[],
): Promise<{ quotes: MoexQuote[]; error: string | null }> {
  const path =
    `/engines/stock/markets/shares/boards/TQBR/securities.json` +
    `?iss.only=marketdata&marketdata.columns=SECID,LAST,LCLOSEPRICE` +
    `&securities=${encodeURIComponent(tickers.join(","))}`;
  // Proxy first when configured: direct attempts fail TLS on untrusted
  // devices, so there is nothing to gain from trying them first.
  const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { quotes: parseMoexMarketdata((await res.json()) as MarketdataJson), error: null };
  } catch (err) {
    return { quotes: [], error: `MOEX ${tickers.join(",")}: ${errMessage(err)}` };
  }
}

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}