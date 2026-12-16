/**
 * CBR daily FX client.
 *
 * www.cbr.ru sends no CORS headers, so direct browser fetches of
 * XML_daily.asp are blocked. The primary feed is the official-rates JSON
 * mirror https://www.cbr-xml-daily.ru/daily_json.js, which serves CORS `*`
 * — the static PWA works with no backend. When a quote proxy is configured
 * (quote-proxy/server.mjs routes /cbr/* server-side) and the mirror fails,
 * we fall back to the proxied raw XML.
 *
 * The XML feed is windows-1251 encoded with comma decimals (`53,7257`):
 * the root is `<ValCurs Date="DD.MM.YYYY">`, and each <Valute> carries both
 * `Value` RUB per `Nominal` units and a precomputed `VunitRate` (= Value ÷
 * Nominal). VunitRate is used when present, else Value ÷ Nominal is computed
 * (mirrors backend/app/services/cbr.py).
 */

import { pyDecimal, pyDiv, pyStr } from "@core/domain/decimal";
import { errMessage } from "./moex";
import { hasQuoteProxy, proxyUrl } from "./proxy";

const MIRROR = "https://www.cbr-xml-daily.ru";
const TIMEOUT_MS = 10_000;

/** Currencies we track from CBR — RUB excluded (it is the base currency). */
export const CBR_CURRENCIES = ["USD", "EUR", "PLN", "BYN"] as const;

export interface CbrRate {
  /** Uppercased CharCode, filtered to CBR_CURRENCIES. */
  currency: string;
  rub_per_unit: string; // Value ÷ Nominal, decimal string
}

export interface CbrDaily {
  /** Feed date in YYYY-MM-DD (from ValCurs Date="DD.MM.YYYY"). */
  date: string;
  rates: CbrRate[];
}

const DATE_ATTR = /<ValCurs\b[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/;
const VALUTE_BLOCK = /<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g;
const CHAR_CODE = /<CharCode>\s*([A-Za-z]{3})\s*<\/CharCode>/;
const NOMINAL = /<Nominal>\s*(\d+(?:\.\d+)?)\s*<\/Nominal>/;
const VALUE = /<Value>\s*([\d.,]+)\s*<\/Value>/;
/** VunitRate may carry scientific notation (e.g. "4,13856E-05" for IRR). */
const VUNIT_RATE = /<VunitRate>\s*([\d.,]+(?:[eE][+-]?\d+)?)\s*<\/VunitRate>/;

/** JSON mirror shapes: `"Date":"2026-12-16T11:30:00+03:00"`, `"USD":{...}` blocks. */
const JSON_DATE = /"Date"\s*:\s*"(\d{4}-\d{2}-\d{2})/;
const JSON_VALUTE = /"([A-Z]{3})"\s*:\s*\{([^{}]*)\}/g;
const JSON_VALUE = /"Value"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/;
const JSON_NOMINAL = /"Nominal"\s*:\s*(\d+(?:\.\d+)?)/;

/**
 * Pure parser — regex/string based, no DOMParser (vitest env is "node", and
 * the moex/okx parsers follow the same pure-function pattern). Returns null
 * when the response isn't a recognizable XML_daily feed.
 */
export function parseCbrDaily(xml: string): CbrDaily | null {
  const dateMatch = DATE_ATTR.exec(xml);
  if (dateMatch === null) return null;
  const [, dd, mm, yyyy] = dateMatch;
  const date = `${yyyy}-${mm}-${dd}`;

  const tracked = new Set<string>(CBR_CURRENCIES);
  const rates: CbrRate[] = [];
  for (const block of xml.matchAll(VALUTE_BLOCK)) {
    const body = block[1] ?? "";
    const code = CHAR_CODE.exec(body)?.[1]?.toUpperCase();
    if (!code || !tracked.has(code)) continue;
    const vunit = VUNIT_RATE.exec(body)?.[1];
    const nominal = NOMINAL.exec(body)?.[1];
    const value = VALUE.exec(body)?.[1];
    if (vunit) {
      rates.push({ currency: code, rub_per_unit: pyStr(pyDecimal(vunit.replace(",", "."))) });
    } else if (nominal && value) {
      const perUnit = pyDiv(pyDecimal(value.replace(",", ".")), pyDecimal(nominal));
      rates.push({ currency: code, rub_per_unit: pyStr(perUnit) });
    }
  }
  return { date, rates };
}

/**
 * Pure parser for the JSON mirror (`daily_json.js`) — regex/string based,
 * same pattern as parseCbrDaily (vitest env is "node"). `Value` is RUB per
 * `Nominal` units; rub_per_unit = Value ÷ Nominal. Returns null when the
 * response isn't a recognizable daily_json feed.
 */
export function parseCbrDailyJson(json: string): CbrDaily | null {
  const dateMatch = JSON_DATE.exec(json);
  if (dateMatch === null) return null;
  const date = dateMatch[1] as string;

  const tracked = new Set<string>(CBR_CURRENCIES);
  const rates: CbrRate[] = [];
  for (const block of json.matchAll(JSON_VALUTE)) {
    const code = block[1]?.toUpperCase();
    if (!code || !tracked.has(code)) continue;
    const body = block[2] ?? "";
    const value = JSON_VALUE.exec(body)?.[1];
    const nominal = JSON_NOMINAL.exec(body)?.[1];
    if (value && nominal) {
      rates.push({ currency: code, rub_per_unit: pyStr(pyDiv(pyDecimal(value), pyDecimal(nominal))) });
    }
  }
  return { date, rates };
}

/** Fetch today's CBR daily rates for the tracked currencies. Never throws. */
export async function fetchCbrDaily(): Promise<{ daily: CbrDaily | null; error: string | null }> {
  // Mirror first: CORS-enabled JSON of the official CBR daily rates, so the
  // static PWA works without any backend. If a proxy is configured and the
  // mirror fails, fall back to the proxied raw XML feed.
  try {
    const res = await fetch(`${MIRROR}/daily_json.js`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const daily = parseCbrDailyJson(await res.text());
    if (daily === null) throw new Error("unrecognized feed");
    return { daily, error: null };
  } catch (err) {
    const viaProxy = hasQuoteProxy() ? await fetchCbrViaProxy() : null;
    if (viaProxy !== null) return viaProxy;
    return { daily: null, error: `CBR: ${errMessage(err)}` };
  }
}

/** Proxied XML_daily.asp passthrough (windows-1251). Returns null on failure. */
async function fetchCbrViaProxy(): Promise<{ daily: CbrDaily | null; error: string | null } | null> {
  try {
    const res = await fetch(proxyUrl("cbr", "/scripts/XML_daily.asp"), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const xml = new TextDecoder("windows-1251").decode(await res.arrayBuffer());
    return { daily: parseCbrDaily(xml), error: null };
  } catch {
    return null;
  }
}