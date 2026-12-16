/**
 * Quote-refresh engine — routes tickers to MOEX/OKX, fetches with progress,
 * and builds PriceRecords for the data store to persist.
 *
 * Routing rule: crypto tickers carry the pair suffix (`BTC-USDT`, matching
 * InstrumentRecord.ticker used by the crypto valuation path) → OKX; everything
 * else is a MOEX TQBR ticker. Record ids are deterministic
 * (`${source}:${instrumentId}:${TICKER}:${date}`) and dated `today`, so
 * re-fetching the same day is an idempotent bulkPut overwrite, while distinct
 * instruments sharing a ticker keep separate rows.
 */
import type { PriceRecord, PriceSource } from "@core/db/records";
import { nowIso } from "@/utils/time";
import { fetchMoexChunk, moexChunkCount, MOEX_CHUNK_SIZE, errMessage } from "./moex";
import { fetchOkxQuote } from "./okx";

export interface QuoteTarget {
  ticker: string;
  instrumentId: string;
}

export interface QuoteRefreshOutcome {
  /** Ready-to-persist price rows (empty when nothing was fetched). */
  records: PriceRecord[];
  /** Per-chunk/per-ticker fetch failures; silent "no quote" is not an error. */
  errors: string[];
  /** Number of price rows produced. */
  fetched: number;
  /**
   * Transient %-change per uppercase ticker (MOEX LASTCHANGEPRCNT). Never
   * persisted — PriceRecord has no change field; consumers (movers UI) read
   * it straight from the refresh outcome. Absent for tickers whose quote
   * carried no finite change.
   */
  changes: Record<string, number>;
}

export function routeTickers(tickers: readonly string[]): { moex: string[]; okx: string[] } {
  const moex: string[] = [];
  const okx: string[] = [];
  for (const t of tickers) {
    if (t.includes("-")) okx.push(t.toUpperCase());
    else moex.push(t.toUpperCase());
  }
  return { moex, okx };
}

/** Total progress units: one per MOEX chunk + one per OKX instrument. */
export function refreshUnitCount(targets: readonly QuoteTarget[]): number {
  const { moex, okx } = routeTickers(targets.map((t) => t.ticker));
  return moexChunkCount(moex.length) + okx.length;
}

export async function runQuoteRefresh(
  targets: readonly QuoteTarget[],
  today: string,
  onProgress: (done: number, total: number) => void,
): Promise<QuoteRefreshOutcome> {
  const errors: string[] = [];
  const byTicker = new Map<string, { price: string; source: PriceSource; change?: number }>();

  const { moex, okx } = routeTickers(targets.map((t) => t.ticker));
  const total = moexChunkCount(moex.length) + okx.length;
  let done = 0;
  onProgress(0, total);

  // MOEX: batched chunks (parallelism unnecessary — sequential keeps the UI honest).
  for (let i = 0; i < moex.length; i += MOEX_CHUNK_SIZE) {
    const chunk = moex.slice(i, i + MOEX_CHUNK_SIZE);
    const { quotes, error } = await fetchMoexChunk(chunk);
    if (error) errors.push(error);
    for (const q of quotes) {
      byTicker.set(
        q.ticker,
        q.change !== undefined ? { price: q.price, source: "moex", change: q.change } : { price: q.price, source: "moex" },
      );
    }
    done += 1;
    onProgress(done, total);
  }

  // OKX: sequential per-instrument loop (small lists; per-ticker error granularity).
  for (const instId of okx) {
    const { quote, error } = await fetchOkxQuote(instId);
    if (error) errors.push(error);
    if (quote) byTicker.set(quote.ticker, { price: quote.price, source: "okx" });
    done += 1;
    onProgress(done, total);
  }

  // Map fetched quotes back to instrument ids (case-insensitive ticker match).
  const records: PriceRecord[] = [];
  for (const target of targets) {
    const hit = byTicker.get(target.ticker.toUpperCase());
    if (!hit) continue;
    records.push({
      id: `${hit.source}:${target.instrumentId}:${target.ticker.toUpperCase()}:${today}`,
      instrument_id: target.instrumentId,
      date: today,
      price: hit.price,
      source: hit.source,
      local_updated_at: nowIso(),
    });
  }
  const changes: Record<string, number> = {};
  for (const [ticker, hit] of byTicker) {
    if (hit.change !== undefined) changes[ticker] = hit.change;
  }
  return { records, errors, fetched: records.length, changes };
}

export function refreshErrorMessage(err: unknown): string {
  return errMessage(err);
}