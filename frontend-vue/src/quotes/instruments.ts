/**
 * MOEX ISS instrument metadata client (phase 5: ticker autocomplete + details).
 *
 * Two endpoints, both routed through the existing quote proxy:
 * - the TQBR board `securities` block (~30 KB — every tradable stock with
 *   SECID/SHORTNAME/ISIN), cached in Dexie `meta` for 7 days and used as the
 *   autocomplete index. ISS's dedicated search endpoint (`/securities/search/`)
 *   returns empty rows, so the cached board list is the working source.
 * - `/securities/{SECID}.json` description card — name/ISIN/type enrichment
 *   for instrument records; `moex_updated_at` on the record gates refetches.
 *
 * Conventions mirror sectors.ts: never-throw fetchers, optional quote proxy,
 * pure column-index parsers, failures stay uncached (retryable).
 */
import { getMeta, setMeta } from "@core/db/schema";
import type { InstrumentRecord } from "@core/db/records";
import { hasQuoteProxy, proxyUrl } from "./proxy";

const BASE = "https://iss.moex.com/iss";
const TIMEOUT_MS = 10_000;
/** Board-list TTL — listings change rarely; a 30 KB fetch isn't worth per-visit. */
const LIST_TTL_MS = 7 * 24 * 3_600_000;

type BlockJson = Record<string, unknown>;

/** Standard ISS named block `{name: {columns, data}}`; malformed → []. */
function blockRows(body: unknown, name: string): unknown[][] {
  if (body === null || typeof body !== "object") return [];
  const block = (body as BlockJson)[name];
  if (block === null || typeof block !== "object" || Array.isArray(block)) return [];
  const data = (block as BlockJson).data;
  if (!Array.isArray(data)) return [];
  return data as unknown[][];
}

/** Column position from the block metadata (index order can vary). */
function columnIndexOf(body: unknown, block: string, column: string): number {
  if (body === null || typeof body !== "object") return -1;
  const b = (body as BlockJson)[block];
  if (b === null || typeof b !== "object" || Array.isArray(b)) return -1;
  const columns = (b as BlockJson).columns;
  if (!Array.isArray(columns)) return -1;
  return columns.findIndex((c) => c === column);
}

/** Cell as trimmed non-empty string, else null. */
function cellText(row: unknown[], index: number): string | null {
  if (index < 0) return null;
  const v = row[index];
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed === "" ? null : trimmed;
}

export interface MoexSecInfo {
  secid: string;
  shortname: string | null;
  secname: string | null;
  isin: string | null;
  currencyid: string | null;
}

/** Pure parser for the board `securities` block; skips rows without SECID. */
export function parseBoardSecurities(body: unknown): MoexSecInfo[] {
  const rows = blockRows(body, "securities");
  if (rows.length === 0) return [];
  const iSec = columnIndexOf(body, "securities", "SECID");
  if (iSec < 0) return [];
  const iShort = columnIndexOf(body, "securities", "SHORTNAME");
  const iName = columnIndexOf(body, "securities", "SECNAME");
  const iIsin = columnIndexOf(body, "securities", "ISIN");
  const iCur = columnIndexOf(body, "securities", "CURRENCYID");
  const out: MoexSecInfo[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const secid = row[iSec];
    if (typeof secid !== "string" || secid.trim() === "") continue;
    out.push({
      secid: secid.trim().toUpperCase(),
      shortname: cellText(row, iShort),
      secname: cellText(row, iName),
      isin: cellText(row, iIsin),
      currencyid: cellText(row, iCur),
    });
  }
  return out;
}

const LIST_META_KEY = "moex.secIndex";
let inflightList: Promise<MoexSecInfo[]> | null = null;

/** Fetch the TQBR board list. Never throws — `[]` on any failure. */
async function fetchSecIndex(): Promise<MoexSecInfo[]> {
  const path =
    "/engines/stock/markets/shares/boards/TQBR/securities.json" +
    "?iss.only=securities&iss.meta=off";
  const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = parseBoardSecurities(await res.json());
    if (list.length === 0) throw new Error("empty securities block");
    return list;
  } catch {
    return [];
  }
}

/**
 * TQBR securities index for autocomplete. Dexie-meta cached for 7 days,
 * concurrent calls share one request, failures return `[]` (retryable).
 */
export function loadMoexSecIndex(): Promise<MoexSecInfo[]> {
  if (inflightList !== null) return inflightList;
  inflightList = (async () => {
    try {
      const cached = await getMeta(LIST_META_KEY);
      if (cached !== undefined) {
        const parsed = JSON.parse(cached) as { savedAt?: number; list?: MoexSecInfo[] };
        const fresh =
          typeof parsed.savedAt === "number" && Date.now() - parsed.savedAt < LIST_TTL_MS;
        if (
          fresh &&
          Array.isArray(parsed.list) &&
          parsed.list.length > 0 &&
          parsed.list.every((s) => typeof s?.secid === "string")
        ) {
          return parsed.list;
        }
      }
    } catch {
      // DB unreadable (closed/quota) or corrupt entry — fetch fresh.
    }
    const list = await fetchSecIndex();
    if (list.length > 0) {
      setMeta(LIST_META_KEY, JSON.stringify({ savedAt: Date.now(), list })).catch(() => {});
    }
    return list;
  })().finally(() => {
    inflightList = null;
  });
  return inflightList;
}

export interface IssCardFields {
  name: string | null;
  short_name: string | null;
  lat_name: string | null;
  issue_name: string | null;
  isin: string | null;
  reg_number: string | null;
  type_name: string | null;
  face_value: string | null;
  list_level: string | null;
}

/**
 * Pure parser for the `/securities/{SECID}` description card — rows are
 * `[field, title, value, …]`; missing/empty fields stay null. Malformed → null.
 */
export function parseIssCard(body: unknown): IssCardFields | null {
  const rows = blockRows(body, "description");
  if (rows.length === 0) return null;
  const iField = columnIndexOf(body, "description", "name");
  const iValue = columnIndexOf(body, "description", "value");
  if (iField < 0 || iValue < 0) return null;
  const fields = new Map<string, string>();
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const key = row[iField];
    const value = row[iValue];
    if (typeof key !== "string" || typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed !== "") fields.set(key.trim().toUpperCase(), trimmed);
  }
  if (fields.size === 0) return null;
  const pick = (key: string): string | null => fields.get(key) ?? null;
  return {
    name: pick("NAME"),
    short_name: pick("SHORTNAME"),
    lat_name: pick("LATNAME"),
    issue_name: pick("ISSUENAME"),
    isin: pick("ISIN"),
    reg_number: pick("REGNUMBER"),
    type_name: pick("TYPENAME"),
    face_value: pick("FACEVALUE"),
    list_level: pick("LISTLEVEL"),
  };
}

/** Fetch one security's card. Never throws; null = failure or no card. */
export async function fetchIssCard(secid: string): Promise<IssCardFields | null> {
  const path =
    `/securities/${encodeURIComponent(secid.toUpperCase())}.json` +
    "?iss.only=description&iss.meta=off";
  const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    return parseIssCard(await res.json());
  } catch {
    return null;
  }
}

export interface TickerSuggestion {
  ticker: string;
  name: string | null;
}

/**
 * Autocomplete over local instruments (always available, offline) then the
 * cached MOEX index. Exact > ticker-prefix > ticker-substring > name-substring;
 * local entries win the dedupe so user data keeps its names. Pure.
 */
export function suggestTickers(
  query: string,
  local: readonly InstrumentRecord[],
  moex: readonly MoexSecInfo[],
  limit = 8,
): TickerSuggestion[] {
  const q = query.trim().toUpperCase();
  if (q === "") return [];
  const candidates: Array<TickerSuggestion & { score: number }> = [];
  const seen = new Set<string>();
  const add = (ticker: string, name: string | null, score: number): void => {
    if (seen.has(ticker)) return;
    seen.add(ticker);
    candidates.push({ ticker, name, score });
  };
  const scoreOf = (ticker: string, name: string | null): number | null => {
    if (ticker === q) return 0;
    if (ticker.startsWith(q)) return 1;
    if (ticker.includes(q)) return 2;
    if (name !== null && name.toUpperCase().includes(q)) return 3;
    return null;
  };
  for (const inst of local) {
    const ticker = inst.ticker.toUpperCase();
    const name = inst.short_name ?? inst.name;
    const score = scoreOf(ticker, name);
    if (score !== null) add(ticker, name, score);
  }
  for (const sec of moex) {
    const name = sec.shortname ?? sec.secname;
    const score = scoreOf(sec.secid, name);
    if (score !== null) add(sec.secid, name, score);
  }
  candidates.sort((a, b) => a.score - b.score || a.ticker.localeCompare(b.ticker));
  return candidates.slice(0, limit).map(({ ticker, name }) => ({ ticker, name }));
}
