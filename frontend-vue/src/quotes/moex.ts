/**
 * MOEX ISS marketdata client — direct browser fetch, or via the quote proxy
 * when `VITE_PROXY_URL` is set. iss.moex.com's cert chain ends at the Russian
 * Trusted Root CA, which browsers don't ship, so direct fetches fail TLS on
 * untrusted devices (iPhone); the proxy (/quote-proxy) fetches server-side and
 * returns the raw body, so parsing below is unchanged. When no proxy is
 * configured, direct fetch works on devices that trust the chain (MOEX echoes
 * Access-Control-Allow-Origin for the Pages origin — verified empirically).
 *
 * Uses board marketdata endpoints filtered by `securities=` — one batched request
 * per chunk returns SECID/LAST/LCLOSEPRICE(/LASTCHANGEPRCNT). Quote = last close
 * (LCLOSEPRICE), falling back to LAST for instruments whose close is unavailable.
 * No history for instrument quotes — current quotes only (plan rev. 4).
 *
 * Boards: stocks trade on TQBR; FX / metals (the `_TOM` family, e.g. GLDRUB_TOM)
 * trade on the currency SELT board CETS and are absent from the stock board —
 * same resolution the old backend did via security-card listing preference.
 * CETS responses omit LCLOSEPRICE, so those quotes come from LAST.
 *
 * Additionally: IMOEX index history (fetchImoexHistory) for the portfolio
 * benchmark overlay — paged 100-rows/request over the history endpoint.
 */

import { hasQuoteProxy, proxyUrl } from "./proxy";

const BASE = "https://iss.moex.com/iss";
const TIMEOUT_MS = 10_000;
/**
 * MOEX edges intermittently stall connections mid-response (observed live:
 * 8s+ hangs on otherwise-valid requests while identical retries complete in
 * <1s, sometimes twice in a row). Two retries absorb the stalls; the app must
 * never depend on the user re-pressing the refresh button to get today's
 * prices. Refresh runs in the background with cached rows as the fallback, so
 * the extra worst-case latency (~30s) is invisible.
 */
export const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 750;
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
  /**
   * LASTCHANGEPRCNT (% vs previous close) — transient: never persisted into
   * PriceRecord (the schema has no change field). Absent when the column is
   * missing or the value is not a finite number.
   */
  change?: number;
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
  const iChange = md.columns.indexOf("LASTCHANGEPRCNT");
  if (iSec < 0) return [];
  const out: MoexQuote[] = [];
  for (const row of md.data) {
    const ticker = row[iSec];
    if (typeof ticker !== "string" || ticker === "") continue;
    const close = iClose >= 0 ? row[iClose] : null;
    const last = iLast >= 0 ? row[iLast] : null;
    const price = positiveNumber(close) ?? positiveNumber(last);
    if (price === null) continue; // suspended / no trading yet → no quote
    const change = iChange >= 0 ? finiteNumber(row[iChange]) : null;
    // Conditional spread: omit the key when absent so `toEqual` assertions on
    // {ticker, price} objects stay valid for responses without the column.
    out.push({ ticker: ticker.toUpperCase(), price, ...(change !== null ? { change } : {}) });
  }
  return out;
}

/** LASTCHANGEPRCNT may arrive as number or numeric string; non-finite → null. */
function finiteNumber(v: string | number | null): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Price columns may arrive as number or numeric string; must be > 0. */
function positiveNumber(v: string | number | null): string | null {
  const n = finiteNumber(v);
  return n !== null && n > 0 ? String(n) : null;
}

export function moexChunkCount(tickerCount: number): number {
  return Math.ceil(tickerCount / MOEX_CHUNK_SIZE);
}

export interface MoexFetchOptions {
  /** Per-attempt timeout; defaults to TIMEOUT_MS. Tests inject 0-delay. */
  retryDelayMs?: number;
  /**
   * Board family: `stock` (TQBR, default) or `currency` (SELT/CETS for the
   * `_TOM` FX/metals family, which the stock board does not list).
   */
  board?: MoexBoard;
}

export type MoexBoard = "stock" | "currency";

/** Securities marketdata endpoints per board family (columns are identical). */
const BOARD_PATHS: Record<MoexBoard, string> = {
  stock: "/engines/stock/markets/shares/boards/TQBR/securities.json",
  currency: "/engines/currency/markets/selt/boards/CETS/securities.json",
};

const delay = (ms: number): Promise<void> =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

/** Fetch quotes for a chunk of tickers. Never throws — failures land in `errors`. */
export async function fetchMoexChunk(
  tickers: readonly string[],
  opts: MoexFetchOptions = {},
): Promise<{ quotes: MoexQuote[]; error: string | null }> {
  const path =
    BOARD_PATHS[opts.board ?? "stock"] +
    `?iss.only=marketdata&marketdata.columns=SECID,LAST,LCLOSEPRICE,LASTCHANGEPRCNT` +
    `&securities=${encodeURIComponent(tickers.join(","))}`;
  // Proxy first when configured: direct attempts fail TLS on untrusted
  // devices, so there is nothing to gain from trying them first.
  const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) {
        return { quotes: parseMoexMarketdata((await res.json()) as MarketdataJson), error: null };
      }
      lastError = `HTTP ${res.status}`;
      // 4xx responses are deterministic — retrying cannot recover them.
      if (res.status >= 400 && res.status < 500) break;
    } catch (err) {
      lastError = errMessage(err);
    }
    if (attempt < MAX_ATTEMPTS) await delay(opts.retryDelayMs ?? RETRY_DELAY_MS);
  }
  return { quotes: [], error: `MOEX ${tickers.join(",")}: ${lastError}` };
}

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// --- IMOEX index history (benchmark overlay) ---

export interface ImoexPoint {
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** Decimal string, > 0. */
  close: string;
}

interface ImoexHistoryJson {
  history?: {
    columns?: string[];
    data?: Array<Array<string | number | null>>;
  };
}

/** Rows per request — ISS history endpoint returns at most 100 per page. */
export const IMOEX_PAGE_SIZE = 100;

/** Pure parser — column-index based (MOEX column order is per-request). */
export function parseImoexHistory(json: ImoexHistoryJson): ImoexPoint[] {
  const h = json.history;
  if (!h || !Array.isArray(h.columns) || !Array.isArray(h.data)) return [];
  const iDate = h.columns.indexOf("TRADEDATE");
  const iClose = h.columns.indexOf("CLOSE");
  if (iDate < 0 || iClose < 0) return [];
  const out: ImoexPoint[] = [];
  for (const row of h.data) {
    const date = row[iDate];
    if (typeof date !== "string" || date === "") continue;
    const close = positiveNumber(row[iClose]);
    if (close !== null) out.push({ date, close });
  }
  return out;
}

/**
 * Fetch IMOEX daily closes from `from` to `till` (inclusive; `till` defaults to
 * now), paging 100 rows per request. Never throws — failures land in `error`
 * (partial points collected before the failure are still returned). Rows are
 * oldest-first, matching the endpoint's ordering.
 */
export async function fetchImoexHistory(
  from: string,
  till?: string,
): Promise<{ points: ImoexPoint[]; error: string | null }> {
  const points: ImoexPoint[] = [];
  let start = 0;
  for (;;) {
    const path =
      `/history/engines/stock/markets/index/securities/IMOEX.json` +
      `?iss.only=history&history.columns=TRADEDATE,CLOSE` +
      `&from=${encodeURIComponent(from)}` +
      `${till ? `&till=${encodeURIComponent(till)}` : ""}` +
      `&start=${start}`;
    const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
    let json: ImoexHistoryJson;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      json = (await res.json()) as ImoexHistoryJson;
    } catch (err) {
      return { points, error: `IMOEX: ${errMessage(err)}` };
    }
    points.push(...parseImoexHistory(json));
    const rows = json.history?.data ?? [];
    if (rows.length < IMOEX_PAGE_SIZE) break; // last page reached
    start += IMOEX_PAGE_SIZE;
  }
  return { points, error: null };
}

// --- per-security daily history (price backfill) ---

/**
 * Fetch a security's daily closes from `from` to `till` (inclusive), paging 100
 * rows per request. Same ISS history shape as IMOEX (TRADEDATE/CLOSE, trading
 * days only), so `parseImoexHistory` parses it unchanged. Stocks live on TQBR,
 * the `_TOM` FX/metals family on CETS — `board` picks the engine path. Rows are
 * oldest-first; partial points before a failure are still returned. Never
 * throws — failures land in `error`.
 */
export async function fetchMoexSecurityHistory(
  ticker: string,
  from: string,
  till: string,
  board: MoexBoard = "stock",
): Promise<{ points: ImoexPoint[]; error: string | null }> {
  const engine =
    board === "currency"
      ? "/history/engines/currency/markets/selt/boards/CETS"
      : "/history/engines/stock/markets/shares/boards/TQBR";
  const basePath =
    `${engine}/securities/${encodeURIComponent(ticker)}.json` +
    `?iss.only=history&history.columns=TRADEDATE,CLOSE` +
    `&from=${encodeURIComponent(from)}&till=${encodeURIComponent(till)}`;
  const points: ImoexPoint[] = [];
  let start = 0;
  for (;;) {
    const path = `${basePath}&start=${start}`;
    const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
    let json: ImoexHistoryJson;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      json = (await res.json()) as ImoexHistoryJson;
    } catch (err) {
      return { points, error: `MOEX ${ticker}: ${errMessage(err)}` };
    }
    points.push(...parseImoexHistory(json));
    const rows = json.history?.data ?? [];
    if (rows.length < IMOEX_PAGE_SIZE) break; // last page reached
    start += IMOEX_PAGE_SIZE;
  }
  return { points, error: null };
}