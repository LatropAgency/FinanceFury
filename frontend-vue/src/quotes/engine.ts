/**
 * Quote-refresh engine — routes tickers to MOEX/OKX, fetches with progress,
 * and builds PriceRecords for the data store to persist.
 *
 * Routing rule: crypto tickers carry the pair suffix (`BTC-USDT`, matching
 * InstrumentRecord.ticker used by the crypto valuation path) → OKX; `_TOM`
 * FX/metals tickers → MOEX currency SELT (CETS); everything else → MOEX stock
 * board (TQBR). Record ids are deterministic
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

/**
 * FX / metals tickers (the `_TOM` family — GLDRUB_TOM and friends) trade on
 * MOEX's currency SELT board (CETS) and are absent from the stock board, so
 * they must be fetched separately — same outcome as the old backend's
 * currency-first listing resolution, without per-ticker card lookups.
 */
export function isCurrencyTicker(ticker: string): boolean {
  return ticker.toUpperCase().endsWith("_TOM");
}

/**
 * Single source of truth for the MOEX board split: `runQuoteRefresh` and
 * `refreshUnitCount` must derive identical chunk groups, so both call this.
 */
export function splitMoexGroups(moex: readonly string[]): { stock: string[]; currency: string[] } {
  return {
    stock: moex.filter((t) => !isCurrencyTicker(t)),
    currency: moex.filter(isCurrencyTicker),
  };
}

/** Total progress units: MOEX stock chunks + currency chunks + OKX instruments. */
export function refreshUnitCount(targets: readonly QuoteTarget[]): number {
  const { moex, okx } = routeTickers(targets.map((t) => t.ticker));
  const { stock, currency } = splitMoexGroups(moex);
  return moexChunkCount(stock.length) + moexChunkCount(currency.length) + okx.length;
}

export async function runQuoteRefresh(
  targets: readonly QuoteTarget[],
  today: string,
  onProgress: (done: number, total: number) => void,
): Promise<QuoteRefreshOutcome> {
  const errors: string[] = [];
  const byTicker = new Map<string, { price: string; source: PriceSource; change?: number }>();

  const { moex, okx } = routeTickers(targets.map((t) => t.ticker));
  const { stock, currency } = splitMoexGroups(moex);
  const total = moexChunkCount(stock.length) + moexChunkCount(currency.length) + okx.length;
  let done = 0;
  onProgress(0, total);

  // MOEX: batched chunks per board family (parallelism unnecessary — sequential
  // keeps the UI honest). `_TOM` FX/metals tickers go to currency SELT/CETS;
  // everything else stays on the stock board TQBR.
  const fetchBoard = async (tickers: readonly string[], board: "stock" | "currency") => {
    for (let i = 0; i < tickers.length; i += MOEX_CHUNK_SIZE) {
      const chunk = tickers.slice(i, i + MOEX_CHUNK_SIZE);
      const { quotes, error } = await fetchMoexChunk(chunk, { board });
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
  };
  await fetchBoard(stock, "stock");
  await fetchBoard(currency, "currency");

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