/**
 * MOEX ISS sector-index membership client (phase 5 diversification).
 *
 * `/securities/{SECID}/indices.json` lists the indices a security belongs to;
 * the 12 MOEX sector indices (mirrors the backend's SECTOR_INDEX_LABELS in
 * moex.py) identify its sector. Labels live in i18n (`sectors.*` namespace),
 * so this module only resolves codes.
 *
 * Conventions mirror dividends.ts: never-throw fetchers, optional quote proxy,
 * per-SECID results cached in the Dexie `meta` table. Unlike bond schedules,
 * sector membership is stable, so the cache has NO TTL — a `null` code (MOEX
 * reports no sector index for this SECID) is cached too, so stocks without a
 * sector don't refetch on every visit. Failures stay uncached (retryable).
 */
import { getMeta, setMeta } from "@core/db/schema";
import { errMessage } from "./moex";
import { hasQuoteProxy, proxyUrl } from "./proxy";

const BASE = "https://iss.moex.com/iss";
const TIMEOUT_MS = 10_000;

/** The 12 MOEX sector indices — the only values `loadSectorCode` can return. */
export const SECTOR_INDEX_CODES: readonly string[] = [
  "MOEXOG", // Oil & Gas
  "MOEXEU", // Electric Utilities
  "MOEXTL", // Telecoms
  "MOEXMM", // Metals & Mining
  "MOEXFN", // Financials
  "MOEXCN", // Consumer
  "MOEXCH", // Chemicals
  "MOEXTN", // Transport
  "MOEXIT", // IT
  "MOEXRE", // Real Estate
  "MOEXSC", // Construction
  "MOEXGH", // Healthcare
];

const SECTOR_CODES = new Set(SECTOR_INDEX_CODES);

type BlockJson = Record<string, unknown>;

/** Standard ISS named block `{indices: {columns, data}}`; malformed → []. */
function blockRows(body: unknown, name: string): unknown[][] {
  if (body === null || typeof body !== "object") return [];
  const block = (body as BlockJson)[name];
  if (block === null || typeof block !== "object" || Array.isArray(block)) return [];
  const data = (block as BlockJson).data;
  if (!Array.isArray(data)) return [];
  return data as unknown[][];
}

/** Column positions from the block metadata (index order can vary). */
function columnIndexOf(body: unknown, block: string, column: string): number {
  if (body === null || typeof body !== "object") return -1;
  const b = (body as BlockJson)[block];
  if (b === null || typeof b !== "object" || Array.isArray(b)) return -1;
  const columns = (b as BlockJson).columns;
  if (!Array.isArray(columns)) return -1;
  return columns.findIndex((c) => c === column);
}

/** True when the payload carries a well-formed `indices` named block. */
function hasIndicesBlock(body: unknown): boolean {
  if (body === null || typeof body !== "object") return false;
  const block = (body as BlockJson).indices;
  if (block === null || typeof block !== "object" || Array.isArray(block)) return false;
  return Array.isArray((block as BlockJson).columns) && Array.isArray((block as BlockJson).data);
}

/**
 * First data row whose SECID is a known sector index code, else null (the
 * security exists but has no sector-index membership). Never throws.
 */
export function parseSectorIndex(body: unknown): string | null {
  const rows = blockRows(body, "indices");
  if (rows.length === 0) return null;
  const col = columnIndexOf(body, "indices", "SECID");
  if (col < 0) return null;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const v = row[col];
    if (typeof v === "string" && SECTOR_CODES.has(v.trim().toUpperCase())) {
      return v.trim().toUpperCase();
    }
  }
  return null;
}

export interface SectorResult {
  /** Sector index code, or null when MOEX reports none for this SECID. */
  code: string | null;
  error: string | null;
}

/** Fetch one SECID's sector. Never throws; `error` non-null → result uncached. */
export async function fetchSectorCode(secid: string): Promise<SectorResult> {
  const path =
    `/securities/${encodeURIComponent(secid.toUpperCase())}/indices.json` +
    `?iss.meta=off&iss.only=indices&indices.columns=SECID,SHORTNAME`;
  const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    // A `null` code is cached permanently — require a well-formed indices
    // block first, so a transient malformed payload can't poison a ticker.
    if (!hasIndicesBlock(body)) throw new Error("malformed indices payload");
    return { code: parseSectorIndex(body), error: null };
  } catch (err) {
    return { code: null, error: `MOEX ${secid}: ${errMessage(err)}` };
  }
}

const inflight = new Map<string, Promise<SectorResult>>();

/**
 * Cached sector resolution for a SECID (uppercase ticker for MOEX instruments).
 * Concurrent calls for one SECID share the in-flight request. Never throws.
 */
export async function loadSectorCode(secid: string): Promise<SectorResult> {
  const key = secid.toUpperCase();
  try {
    const cached = await getMeta(`sector.${key}`);
    if (cached !== undefined) {
      const parsed = JSON.parse(cached) as { code?: string | null };
      if (parsed.code === null || (typeof parsed.code === "string" && SECTOR_CODES.has(parsed.code))) {
        return { code: parsed.code ?? null, error: null };
      }
      // Corrupt/unknown code — fall through to a fresh fetch.
    }
  } catch {
    // DB unreadable (closed/quota) or corrupt entry — fetch fresh.
  }
  const running = inflight.get(key);
  if (running) return running;
  const task = fetchSectorCode(key).then((res) => {
    if (res.error === null) {
      setMeta(`sector.${key}`, JSON.stringify({ code: res.code })).catch(() => {});
    }
    return res;
  });
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}