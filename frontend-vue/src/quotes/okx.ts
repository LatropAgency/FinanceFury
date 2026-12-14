/**
 * OKX spot ticker client — direct browser fetch (OKX echoes CORS origins,
 * verified empirically). One request per instrument (`/v5/market/ticker?instId=`)
 * so failures are per-ticker; the engine loops sequentially with progress.
 * instId format matches the app's crypto tickers: `${COIN}-USDT`.
 */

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
  const url = `${BASE}/v5/market/ticker?instId=${encodeURIComponent(instId)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const price = parseOkxTicker(await res.json() as OkxTickerJson);
    return { quote: price === null ? null : { ticker: instId, price }, error: null };
  } catch (err) {
    return {
      quote: null,
      error: `OKX ${instId}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}