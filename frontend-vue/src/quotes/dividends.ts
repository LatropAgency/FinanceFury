/**
 * MOEX ISS corporate-schedule client (bondization): coupon payments,
 * amortizations and maturity/redemptions per security — the bond half of the
 * calendar screen. ISS echoes CORS, so the direct BASE works; the optional
 * proxy stays available like everywhere else here.
 *
 * Conventions mirror moex.ts: never-throw fetchers, `0000-00-00` = no date,
 * per-SECID results cached in the Dexie `meta` table with a same-day TTL.
 * Share dividends are deliberately out of scope (no free CORS-clean source),
 * so received-dividend events come from Finam operations instead.
 */
import { getMeta, setMeta } from "@core/db/schema";
import { pyCmp, pyDecimal, pyDiv, pyMul, pyStr, parseDec, type PyDecimal } from "@core/domain/decimal";
import { errMessage } from "./moex";
import { hasQuoteProxy, proxyUrl } from "./proxy";

const ZERO: PyDecimal = pyDecimal("0");
const HUNDRED: PyDecimal = pyDecimal("100");

const BASE = "https://iss.moex.com/iss";
const TIMEOUT_MS = 10_000;

export interface BondEvent {
  /** Payment date, ISO `YYYY-MM-DD`. */
  date: string;
  /** "coupon" | "amortization" | "redemption". */
  kind: "coupon" | "amortization" | "redemption";
  /** Per-bond payment in `currency` (zero for redemption amortizations with
   * no face value left). */
  amount: string;
  currency: string;
  /** Nominal fraction returned on this date (% of face value), 0 otherwise. */
  face_pct: string;
}

export interface BondSchedule {
  /** ISS SECID echoed by the response ("—" when the security is unknown). */
  secid: string;
  events: BondEvent[];
  /** False when MOEX reports no such security — callers treat that as "not a bond". */
  known: boolean;
}

type BlockJson = Record<string, unknown>;

/** Standard ISS named block `{coupons: {columns|metadata, data}}`; anything
 * missing, empty or malformed (HTML stubs) yields [] — "no events", never thrown. */
function blockRows(body: unknown, name: string): unknown[][] {
  if (body === null || typeof body !== "object") return [];
  const block = (body as BlockJson)[name];
  if (block === null || typeof block !== "object" || Array.isArray(block)) return [];
  const data = (block as BlockJson).data;
  if (!Array.isArray(data)) return [];
  return data as unknown[][];
}

/** String cell → trimmed string; non-strings → "". */
function cell(row: unknown[], index: number): string {
  const v = row[index];
  return typeof v === "string" ? v.trim() : "";
}

/** Numeric cell → string; garbage/empty → "0". Keeps decimal-string contract. */
function numCell(row: unknown[], index: number): string {
  const v = row[index];
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string" && v.trim() !== "") return v.trim();
  return "0";
}

/**
 * Per-bond payment = `value` when > 0, else `facevalue × valueprc / 100`
 * (amortizations carry only the latter). "0" when neither applies.
 */
function perBondPayment(row: unknown[], valueIdx: number, faceIdx: number, prcIdx: number): string {
  const value = parseDec(numCell(row, valueIdx));
  if (value !== null && pyCmp(value, ZERO) > 0) return pyStr(value);
  const face = parseDec(numCell(row, faceIdx));
  const prc = parseDec(numCell(row, prcIdx));
  if (face === null || prc === null) return "0";
  const payment = pyDiv(pyMul(face, prc), HUNDRED);
  return pyCmp(payment, ZERO) > 0 ? pyStr(payment) : "0";
}

/** ISS marks unset dates with "0000-00-00"; anything else must look ISO-ish. */
function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith("0000");
}

export interface ParsedBondization {
  events: BondEvent[];
  /** True when any block named in the payload carries rows. */
  known: boolean;
}

/**
 * Parse a bondization.json payload into calendar events. Pure and total:
 * unknown blocks, empty dates and bad numerics are skipped, never thrown.
 * Per-bond payment = `value` when > 0, else `facevalue × valueprc / 100`
 * (amortizations carry only the latter); currency = `faceunit`.
 */
export function parseBondization(body: unknown): ParsedBondization {
  const events: BondEvent[] = [];
  let known = false;

  const coupons = blockRows(body, "coupons");
  if (coupons.length > 0) {
    known = true;
    for (const row of coupons) {
      const date = cell(row, 3); // coupondate
      if (!isIsoDate(date)) continue;
      events.push({
        date,
        kind: "coupon",
        amount: perBondPayment(row, 9, 7, 10), // value, facevalue, valueprc
        currency: cell(row, 8) || "RUB", // faceunit
        face_pct: "0",
      });
    }
  }

  const amortizations = blockRows(body, "amortizations");
  if (amortizations.length > 0) {
    known = true;
    for (const row of amortizations) {
      const date = cell(row, 3); // amortdate
      if (!isIsoDate(date)) continue;
      const isMaturity = cell(row, 10) === "maturity"; // data_source
      events.push({
        date,
        kind: isMaturity ? "redemption" : "amortization",
        amount: perBondPayment(row, 8, 4, 7), // value, facevalue, valueprc
        currency: cell(row, 6) || "RUB", // faceunit
        face_pct: numCell(row, 7), // valueprc (% of face returned)
      });
    }
  }

  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { events, known };
}

/**
 * Fetch one SECID's schedule. Never throws; `error` is non-null on failure and
 * the result is not cached, so the next call retries. `known: false` with no
 * error means MOEX has no such security (stocks land here — empty blocks).
 */
export async function fetchBondSchedule(
  secid: string,
): Promise<{ schedule: BondSchedule | null; error: string | null }> {
  const path = `/securities/${encodeURIComponent(secid.toUpperCase())}/bondization.json?limit=unlimited`;
  const url = hasQuoteProxy() ? proxyUrl("moex", path) : `${BASE}${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = parseBondization((await res.json()) as unknown);
    const echoed = secid.toUpperCase();
    return {
      schedule: { secid: echoed, events: parsed.events, known: parsed.known },
      error: null,
    };
  } catch (err) {
    return { schedule: null, error: `MOEX ${secid}: ${errMessage(err)}` };
  }
}

export interface LoadBondResult {
  schedule: BondSchedule | null;
  error: string | null;
}

/**
 * SECID = uppercase ticker for MOEX instruments. Same-day results are cached
 * in `meta`; concurrent calls for one SECID share the in-flight request.
 * Never throws; failures land in `error` and stay uncached (retryable).
 */
const inflight = new Map<string, Promise<LoadBondResult>>();

export async function loadBondSchedule(secid: string, today: string): Promise<LoadBondResult> {
  const key = secid.toUpperCase();
  let cached: string | undefined;
  try {
    cached = await getMeta(`bond.${key}.${today}`);
  } catch {
    // DB unreadable (closed/quota) — treat as a cache miss and fetch fresh.
  }
  if (cached !== undefined) {
    try {
      return { schedule: JSON.parse(cached) as BondSchedule, error: null };
    } catch {
      // Corrupt cache entry — fall through to a fresh fetch.
    }
  }
  const running = inflight.get(key);
  if (running) return running;
  const task = fetchBondSchedule(key).then(({ schedule, error }) => {
    if (schedule && error === null) {
      setMeta(`bond.${key}.${today}`, JSON.stringify(schedule)).catch(() => {});
    }
    return { schedule, error };
  });
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}