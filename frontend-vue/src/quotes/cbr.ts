/**
 * CBR daily FX client — https://www.cbr.ru/scripts/XML_daily.asp.
 *
 * CBR sends no CORS headers, so browser fetches only work through the quote
 * proxy (quote-proxy/server.mjs routes /cbr/* server-side). With no proxy
 * configured the direct fetch fails and the error surfaces in the UI; the
 * parser is unchanged either way (the proxy is a passthrough of the raw body).
 *
 * The daily XML is windows-1251 encoded with comma decimals (`53,7257`):
 * the root is `<ValCurs Date="DD.MM.YYYY">`, and each <Valute> carries both
 * `Value` RUB per `Nominal` units and a precomputed `VunitRate` (= Value ÷
 * Nominal). VunitRate is used when present, else Value ÷ Nominal is computed
 * (mirrors backend/app/services/cbr.py).
 */

import { pyDecimal, pyDiv, pyStr } from "@core/domain/decimal";
import { errMessage } from "./moex";
import { hasQuoteProxy, proxyUrl } from "./proxy";

const BASE = "https://www.cbr.ru";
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

/** Fetch today's CBR daily rates for the tracked currencies. Never throws. */
export async function fetchCbrDaily(): Promise<{ daily: CbrDaily | null; error: string | null }> {
  const path = "/scripts/XML_daily.asp";
  // Proxy first: CBR blocks direct browser fetches (no CORS), so there is
  // nothing to gain from trying direct when the proxy is configured.
  const url = hasQuoteProxy() ? proxyUrl("cbr", path) : `${BASE}${path}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = new TextDecoder("windows-1251").decode(await res.arrayBuffer());
    return { daily: parseCbrDaily(xml), error: null };
  } catch (err) {
    return { daily: null, error: `CBR: ${errMessage(err)}` };
  }
}