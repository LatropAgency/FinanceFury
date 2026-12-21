/**
 * Dividend & coupon calendar (Snowball parity, phase 2).
 *
 * Two event streams, both converted to the UI display currency at the event
 * date via `cx`:
 *  - received dividends — Finam/manual operations of type "dividend" on or
 *    before `asOf` (share dividends have no announced-date source, so the
 *    future side is bond schedules only);
 *  - bond schedules — MOEX ISS bondization (coupons, amortizations,
 *    redemptions) for held positions, future dates only (past payments are
 *    already reflected in operations).
 *
 * The до/после налога toggle applies to dividend events only: bond coupons
 * are shown gross (no speculative tax math).
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { cx } from "@core/domain/fx";
import { pyAdd, pyCmp, pyDecimal, pyMul, pyStr, parseDec, type PyDecimal } from "@core/domain/decimal";
import { opsForAccount, tickerMap } from "@core/domain/readData";
import { makeTickerResolver } from "@core/domain/portfolio";
import { loadBondSchedule, type BondSchedule } from "@/quotes/dividends";
import { errMessage } from "@/quotes/moex";
import { todayIso } from "@/utils/dates";
import { persistedRef } from "@/utils/prefs";
import { useDataStore } from "./data";
import { usePortfolioStore } from "./portfolio";
import { useUiStore } from "./ui";

export type TaxMode = "net" | "gross";

export type EventKind = "dividend" | "coupon" | "amortization" | "redemption";

export interface CalendarEvent {
  /** ISO `YYYY-MM-DD`. */
  date: string;
  kind: EventKind;
  ticker: string;
  name: string;
  /** Display-currency amount in the selected tax mode (decimal string). */
  amount: string;
  status: "received" | "planned";
}

export interface CalendarMonth {
  /** `YYYY-MM`; groups are newest-first, events inside newest-first too. */
  month: string;
  total: string;
  events: CalendarEvent[];
}

const ZERO: PyDecimal = pyDecimal("0");

function byDate(a: CalendarEvent, b: CalendarEvent): number {
  if (a.date < b.date) return -1;
  if (a.date > b.date) return 1;
  return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
}

/** Newest first (whole comparator reversed). */
function byDateDesc(a: CalendarEvent, b: CalendarEvent): number {
  return -byDate(a, b);
}

export const useCalendarStore = defineStore("calendar", () => {
  const data = useDataStore();
  const ui = useUiStore();
  const portfolio = usePortfolioStore();

  /** After-tax ("net") / pre-tax ("gross") toggle; dividends only. */
  const taxMode = persistedRef<TaxMode>("calendar.taxMode", "net");
  /** Year filter; null = all years. */
  const yearFilter = ref<number | null>(null);

  /**
   * Gross dividend derivation (confirmed Finam semantics): `dividend_gross`
   * when the comment carried it, else net + withholding tax, else net.
   */
  function grossOf(op: { amount: string; dividend_gross: string | null; tax: string | null }, net: PyDecimal): PyDecimal {
    const stated = parseDec(op.dividend_gross);
    if (stated !== null) return stated;
    const tax = parseDec(op.tax);
    return tax !== null ? pyAdd(net, tax) : net;
  }

  /** Received dividend events from in-scope operations (date ≤ asOf). */
  const dividendEvents = computed<CalendarEvent[]>(() => {
    const rates = data.readData.fxRates;
    const tickerOf = makeTickerResolver(data.readData);
    const instByTicker = tickerMap(data.readData);
    const events: CalendarEvent[] = [];
    for (const accountId of portfolio.scopeBrokerIds) {
      for (const op of opsForAccount(data.readData, accountId)) {
        if (op.type !== "dividend" || op.op_date > ui.asOf) continue;
        const ticker = tickerOf(op);
        if (ticker === null) continue;
        const net = parseDec(op.amount);
        if (net === null) continue;
        const amount = taxMode.value === "gross" ? grossOf(op, net) : net;
        const inst = instByTicker.get(ticker);
        events.push({
          date: op.op_date,
          kind: "dividend",
          ticker,
          name: inst?.short_name ?? inst?.name ?? ticker,
          amount: pyStr(cx(rates, amount, op.currency, ui.displayCurrency, op.op_date)),
          status: "received",
        });
      }
    }
    return events.sort(byDate);
  });

  // -------------------------------------------------------------------------
  // Bond schedules (async, same-day Dexie cache inside loadBondSchedule)
  // -------------------------------------------------------------------------

  /** Cached schedules keyed by uppercase ticker (SECID). */
  const schedules = ref(new Map<string, BondSchedule>());
  const status = ref<"idle" | "loading" | "ready" | "error">("idle");
  const error = ref<string | null>(null);

  /** Held tickers with positive quantity — schedule lookup candidates. */
  const heldTickers = computed<string[]>(() => {
    const set = new Set<string>();
    for (const pos of portfolio.positions) {
      const qty = parseDec(pos.quantity);
      if (qty === null || pyCmp(qty, ZERO) <= 0) continue;
      set.add(pos.ticker.toUpperCase());
    }
    return [...set];
  });

  let schedulesLoading = false;
  let schedulesDirty = false;

  /**
   * Fetch schedules for held tickers not yet cached in memory. Never throws;
   * per-ticker failures land in `error` and stay retryable (no meta cache).
   */
  async function ensureSchedules(): Promise<void> {
    if (schedulesLoading) {
      schedulesDirty = true;
      return;
    }
    const missing = heldTickers.value.filter((t) => !schedules.value.has(t));
    if (missing.length === 0) return;
    schedulesLoading = true;
    status.value = "loading";
    error.value = null;
    const today = todayIso();
    const errors: string[] = [];
    try {
      const results = await Promise.all(missing.map((t) => loadBondSchedule(t, today)));
      results.forEach((res, i) => {
        if (res.schedule !== null) {
          schedules.value.set(missing[i], res.schedule);
        } else if (res.error !== null) {
          errors.push(res.error);
        }
      });
      if (errors.length > 0) {
        error.value = errors.join("; ");
        status.value = "error";
      } else {
        status.value = "ready";
      }
    } catch (err) {
      // Defensive guard: loadBondSchedule promises never to throw, but the
      // store docstring does too — surface any rejection instead of hanging.
      error.value = errMessage(err);
      status.value = "error";
    } finally {
      schedulesLoading = false;
      if (schedulesDirty) {
        schedulesDirty = false;
        await ensureSchedules();
      }
    }
  }

  /**
   * Future bond events for held positions: per-bond amount × current quantity,
   * converted at the event date. Unknown tickers (stocks) contribute nothing;
   * past dates are skipped — those payments already sit in operations.
   */
  const bondEvents = computed<CalendarEvent[]>(() => {
    const rates = data.readData.fxRates;
    const events: CalendarEvent[] = [];
    for (const pos of portfolio.positions) {
      const qty = parseDec(pos.quantity);
      if (qty === null || pyCmp(qty, ZERO) <= 0) continue;
      const schedule = schedules.value.get(pos.ticker.toUpperCase());
      if (schedule === undefined || !schedule.known) continue;
      for (const ev of schedule.events) {
        if (ev.date <= ui.asOf) continue;
        const perBond = parseDec(ev.amount);
        if (perBond === null || pyCmp(perBond, ZERO) <= 0) continue;
        events.push({
          date: ev.date,
          kind: ev.kind,
          ticker: pos.ticker,
          name: pos.short_name ?? pos.name ?? pos.ticker,
          amount: pyStr(cx(rates, pyMul(perBond, qty), ev.currency, ui.displayCurrency, ev.date)),
          status: "planned",
        });
      }
    }
    return events.sort(byDate);
  });

  const events = computed<CalendarEvent[]>(() =>
    [...dividendEvents.value, ...bondEvents.value].sort(byDate),
  );

  /** Years with events, descending — filter chips. */
  const years = computed<number[]>(() => {
    const set = new Set<number>();
    for (const ev of events.value) set.add(Number(ev.date.slice(0, 4)));
    return [...set].sort((a, b) => b - a);
  });

  /** Events within the selected year (null = all). */
  const filtered = computed<CalendarEvent[]>(() =>
    yearFilter.value === null
      ? events.value
      : events.value.filter((ev) => Number(ev.date.slice(0, 4)) === yearFilter.value),
  );

  /** Month groups with per-month totals, newest month first. */
  const months = computed<CalendarMonth[]>(() => {
    const byMonth = new Map<string, { total: PyDecimal; events: CalendarEvent[] }>();
    for (const ev of filtered.value) {
      const key = ev.date.slice(0, 7);
      const hit = byMonth.get(key);
      const amount = parseDec(ev.amount) ?? ZERO;
      if (hit) {
        hit.total = pyAdd(hit.total, amount);
        hit.events.push(ev);
      } else {
        byMonth.set(key, { total: amount, events: [ev] });
      }
    }
    return [...byMonth.entries()]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([month, v]) => ({
        month,
        total: pyStr(v.total),
        events: [...v.events].sort(byDateDesc),
      }));
  });

  /** Totals for the stat header: received vs planned (display currency). */
  const totals = computed(() => {
    let received = ZERO;
    let planned = ZERO;
    for (const ev of filtered.value) {
      const amount = parseDec(ev.amount) ?? ZERO;
      if (ev.status === "received") received = pyAdd(received, amount);
      else planned = pyAdd(planned, amount);
    }
    return { received: pyStr(received), planned: pyStr(planned) };
  });

  function setTaxMode(mode: TaxMode): void {
    taxMode.value = mode;
  }

  function setYearFilter(year: number | null): void {
    yearFilter.value = year;
  }

  return {
    taxMode,
    yearFilter,
    heldTickers,
    dividendEvents,
    bondEvents,
    events,
    years,
    filtered,
    months,
    totals,
    status,
    error,
    ensureSchedules,
    setTaxMode,
    setYearFilter,
  };
});