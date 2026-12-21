/**
 * CBR FX history archive — fills missing past rate dates so capital history
 * converts non-RUB holdings on every chart day.
 *
 * Why: only today's CBR rate is synced (stores/prices.ts syncCbrRates), so
 * past chart days have no covering rate row — without the archive `getRate`
 * falls back to the latest known rate (today's), flattening history at one
 * rate; the archive restores real per-date conversion. The archive endpoint
 * `XML_daily.asp?date_req=DD.MM.YYYY` returns the latest rate block
 * on-or-before the requested date, in the same XML_daily format the daily
 * feed serves, so parseCbrDaily parses it as-is.
 *
 * Proxy-only: www.cbr.ru sends no CORS headers (verified) and the JSON mirror
 * has no archive, so the store gates this on hasQuoteProxy() — with no proxy
 * configured nothing is fetched.
 *
 * Calendar (empirically probed 2016–2026): rate blocks are dated Tue–Sat with
 * real Saturday values; Sunday/Monday never carry blocks (date_req falls back
 * to the prior Saturday). The planner requests Tue–Sat only; rows are keyed by
 * the returned block date, so holiday fallbacks are idempotent overwrites and
 * a holiday date stays "missing" — re-requested each boot, which is cheap and
 * harmless (backfill from the prior block already covers that chart day).
 *
 * Idempotency: rows reuse the daily-sync id scheme (`cbr-<currency>-<date>`,
 * source "cbr") — never colliding with manual rows (newId), and getRate
 * precedence keeps manual overrides winning on-or-before their date.
 */
import { childCountsMap, listIncludedInCapital, type ReadData } from "@core/domain/readData";
import { parseCbrDaily, type CbrDaily } from "./cbr";
import { errMessage } from "./moex";
import { proxyUrl } from "./proxy";

const TIMEOUT_MS = 10_000;

/** Requests per chunk — the browser caps connections per host at ~6 anyway. */
export const FX_ARCHIVE_CHUNK_SIZE = 6;

/**
 * Currencies whose rates capital history actually consumes (getRate treats RUB
 * as the identity base — a RUB row is never needed):
 * - leaf accounts included in capital (parents with children are excluded
 *   from history and never converted);
 * - per account, only the convertAmount legs that run: identity (currency =
 *   reporting) consumes nothing, RUB↔X consumes only the non-RUB side, X↔Y
 *   consumes both sides;
 * - crypto routes through COIN-USDT price then USDT-as-USD, so the coin's own
 *   rate is never consumed — its FX leg is always USD→reporting (USDT needs no
 *   quote, but the USD leg still converts).
 * An empty set means no conversion ever happens (RUB-only data) → the caller
 * skips fetching entirely.
 */
export function requiredFxCurrencies(data: ReadData, displayCurrency: string): string[] {
  const childCounts = childCountsMap(data);
  const leaves = listIncludedInCapital(data).filter((a) => (childCounts.get(a.id) ?? 0) === 0);
  const reporting = displayCurrency.toUpperCase();
  const set = new Set<string>();
  for (const acc of leaves) {
    if (acc.kind === "crypto") {
      if (reporting === "USD") continue; // crypto values as USD; identity leg
      set.add("USD");
      if (reporting !== "RUB") set.add(reporting); // cross leg USD→X
      continue;
    }
    const code = acc.currency.toUpperCase();
    if (code === reporting) continue; // identity leg
    if (code === "RUB") {
      set.add(reporting); // RUB→X: only rate(X)
    } else if (reporting === "RUB") {
      set.add(code); // X→RUB: only rate(X)
    } else {
      set.add(code); // X→Y cross: both legs' rates
      set.add(reporting);
    }
  }
  return [...set].sort();
}

/**
 * Missing CBR block dates over [from, to]: Tue–Sat dates without a cached row.
 * Sun/Mon are skipped — no block exists there (the request would fall back to
 * the prior Saturday, already covered). `coveredDates` holds ISO dates of
 * existing cbr rows (any tracked currency — one block serves all of them).
 */
export function planFxHistory(
  coveredDates: ReadonlySet<string>,
  from: string,
  to: string,
): string[] {
  const out: string[] = [];
  if (from > to) return out;
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor.getTime() <= end.getTime()) {
    const dow = cursor.getUTCDay(); // 0=Sun … 6=Sat; blocks exist Tue(2)–Sat(6)
    if (dow >= 2 && dow <= 6) {
      const iso = cursor.toISOString().slice(0, 10);
      if (!coveredDates.has(iso)) out.push(iso);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/**
 * Fetch one archive date — the latest rate block on-or-before `isoDate`.
 * Never throws: failures land in `error` (the store chunks and persists what
 * succeeded; missing dates stay open for the next boot's row-based gate).
 */
export async function fetchCbrArchiveDate(
  isoDate: string,
): Promise<{ daily: CbrDaily | null; error: string | null }> {
  const ddMmYyyy = `${isoDate.slice(8, 10)}.${isoDate.slice(5, 7)}.${isoDate.slice(0, 4)}`;
  try {
    const res = await fetch(proxyUrl("cbr", `/scripts/XML_daily.asp?date_req=${ddMmYyyy}`), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { daily: null, error: `CBR archive: HTTP ${res.status}` };
    const xml = new TextDecoder("windows-1251").decode(await res.arrayBuffer());
    const daily = parseCbrDaily(xml);
    if (daily === null) return { daily: null, error: "CBR archive: unrecognized feed" };
    return { daily, error: null };
  } catch (err) {
    return { daily: null, error: `CBR archive: ${errMessage(err)}` };
  }
}

