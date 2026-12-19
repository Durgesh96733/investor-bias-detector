import { attentionSignal } from './attention';
import { toCsv } from './csv';
import { addCalendarDays, isWeekendIso } from './dates';
import type { PriceBook } from './prices';
import type { PriceSeries, Side, Trade } from './types';

/**
 * Deterministic synthetic data for the three sample investors. Everything is
 * driven by a seeded PRNG so samples and tests are reproducible.
 */

/** Disposition profile: portfolio review cadence (trading days) and break-even band. */
const REVIEW_EVERY = 10;
const BE_BAND = 0.01;

export type Profile = 'disciplined' | 'disposition' | 'overtrader';
export const PROFILES: readonly Profile[] = ['disciplined', 'disposition', 'overtrader'];

/** mulberry32 — small, fast, seedable PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function roundTick(x: number): number {
  return Math.round(x * 20) / 20; // ₹0.05 tick
}

/** Weekday calendar of `n` trading days starting at `start`. */
export function weekdayCalendar(start: string, n: number): string[] {
  const out: string[] = [];
  let d = start;
  while (out.length < n) {
    if (!isWeekendIso(d)) out.push(d);
    d = addCalendarDays(d, 1);
  }
  return out;
}

/** Synthetic GBM closes with log-normal volume and occasional volume spikes. */
export function syntheticSeries(symbol: string, dates: readonly string[], seed: number, startPrice = 500): PriceSeries {
  const rand = mulberry32(seed);
  const close: number[] = [];
  const volume: number[] = [];
  let p = startPrice;
  for (let i = 0; i < dates.length; i++) {
    if (i > 0) p = Math.max(1, p * Math.exp(0.0003 + 0.018 * gaussian(rand)));
    close.push(round2(p));
    const spike = rand() < 0.04 ? 3 + 2 * rand() : 1;
    volume.push(Math.round(1_000_000 * Math.exp(0.3 * gaussian(rand)) * spike));
  }
  return { symbol, dates: [...dates], close, volume };
}

interface Holding {
  qty: number;
  cost: number;
  openIdx: number;
  wasUnderwater: boolean;
}

interface Gen {
  rand: () => number;
  trades: Omit<Trade, 'row'>[];
  holdings: Map<string, Holding>;
}

function tradePrice(g: Gen, close: number, roundTo10: boolean): number {
  if (roundTo10 && close >= 200) return Math.round(close / 10) * 10;
  return roundTick(close * (1 + (g.rand() - 0.5) * 0.006));
}

function record(g: Gen, date: string, symbol: string, side: Side, quantity: number, price: number): void {
  const fees = round2(quantity * price * 0.001 + 15);
  g.trades.push({ date, symbol, side, quantity, price, fees, id: null });
}

function buy(g: Gen, date: string, idx: number, symbol: string, close: number, budget: number, roundTo10 = false): void {
  if (!Number.isFinite(close)) return;
  const price = tradePrice(g, close, roundTo10);
  const qty = Math.floor(budget / price);
  if (qty < 1) return;
  record(g, date, symbol, 'BUY', qty, price);
  const h = g.holdings.get(symbol);
  const cost = qty * price;
  if (h) {
    h.cost += cost;
    h.qty += qty;
  } else g.holdings.set(symbol, { qty, cost, openIdx: idx, wasUnderwater: false });
}

function sellAll(g: Gen, date: string, symbol: string, close: number, roundTo10 = false): void {
  const h = g.holdings.get(symbol);
  if (!h || !Number.isFinite(close)) return;
  record(g, date, symbol, 'SELL', h.qty, tradePrice(g, close, roundTo10));
  g.holdings.delete(symbol);
}

function pick<T>(rand: () => number, xs: readonly T[]): T | undefined {
  return xs[Math.floor(rand() * xs.length)];
}

/**
 * Generate one synthetic investor's trades against `book`.
 * - disciplined: equal-weight basket; every ~60 trading days cuts the weakest holding
 * - disposition: sells winners quickly, holds losers, dumps losers at break-even
 * - overtrader: buys the day after attention signals at round-number prices, flips in days
 */
export function generateInvestor(profile: Profile, book: PriceBook, symbols: readonly string[], seed: number): Trade[] {
  const g: Gen = { rand: mulberry32(seed), trades: [], holdings: new Map() };
  const ref = book.get(symbols[0] as string);
  if (!ref) throw new Error('generateInvestor: no price data for symbols');
  const dates = ref.dates;
  // Prices are looked up by date (as of that day) so series need not share a calendar.
  const close = (sym: string, i: number): number => book.asOf(sym, dates[i] as string)?.close ?? Number.NaN;
  const startIdx = 300; // leave a year of history for attention signals
  const notHeld = () => symbols.filter((s) => !g.holdings.has(s) && book.covers(s, dates[cur] as string));
  let cur = startIdx;

  for (let i = startIdx; i < dates.length; i++) {
    const date = dates[i] as string;
    cur = i;
    if (profile === 'disciplined') {
      if (i === startIdx) {
        for (const s of notHeld().slice(0, 8)) buy(g, date, i, s, close(s, i), 50_000);
      } else if ((i - startIdx) % 60 === 0) {
        // Discipline: cut the weakest position (vs its cost), let winners run.
        let victim: string | undefined;
        let worst = Number.POSITIVE_INFINITY;
        for (const [s, h] of g.holdings) {
          const ret = close(s, i) / (h.cost / h.qty) - 1;
          if (ret < worst) {
            worst = ret;
            victim = s;
          }
        }
        if (victim) {
          sellAll(g, date, victim, close(victim, i));
          const repl = pick(g.rand, notHeld());
          if (repl) buy(g, date, i, repl, close(repl, i), 50_000);
        }
      }
    } else if (profile === 'disposition') {
      for (const [s, h] of g.holdings) {
        if (close(s, i) < (h.cost / h.qty) * 0.97) h.wasUnderwater = true;
      }
      if (i === startIdx) {
        for (const s of notHeld().slice(0, 10)) buy(g, date, i, s, close(s, i), 40_000);
      } else {
        const review = (i - startIdx) % REVIEW_EVERY === 0;
        let sold = 0;
        for (const [s, h] of [...g.holdings]) {
          if (!review) break;
          const ret = close(s, i) / (h.cost / h.qty) - 1;
          // "Just get me back to even": dump a former loser once it is back near cost.
          const atBreakEven = h.wasUnderwater && Math.abs(ret) <= BE_BAND;
          if (atBreakEven || (ret > 0.06 && g.rand() < 0.75) || (ret < -0.04 && g.rand() < 0.03)) {
            sellAll(g, date, s, close(s, i));
            sold++;
          }
        }
        for (let k = 0; k < sold; k++) {
          const repl = pick(g.rand, notHeld());
          if (repl) buy(g, date, i, repl, close(repl, i), 40_000);
        }
      }
    } else {
      for (const [s, h] of [...g.holdings]) {
        if (i - h.openIdx >= 2 + Math.floor(g.rand() * 4)) sellAll(g, date, s, close(s, i), true);
      }
      if (g.rand() < 0.6) {
        const hot = notHeld().filter((s) => {
          const series = book.get(s) as PriceSeries;
          const j = book.indexAsOf(s, dates[i - 1] as string);
          const sig = series.dates[j] === dates[i - 1] ? attentionSignal(series, j) : null;
          return sig !== null && (sig.top || sig.spike);
        });
        const s = pick(g.rand, hot);
        if (s) buy(g, date, i, s, close(s, i), 60_000, true);
      }
    }
  }
  return g.trades.map((t, k) => ({ ...t, row: k + 2 }));
}

/** Synthetic universe used by unit tests: N symbols + NIFTY50 index on a weekday calendar. */
export function syntheticUniverse(
  nSymbols: number,
  nDays: number,
  seed: number,
  start = '2019-01-01',
): { series: PriceSeries[]; symbols: string[] } {
  const dates = weekdayCalendar(start, nDays);
  const rand = mulberry32(seed);
  const symbols = Array.from({ length: nSymbols }, (_, k) => `SYM${String.fromCharCode(65 + (k % 26))}${Math.floor(k / 26) || ''}`);
  const series = symbols.map((s, k) => syntheticSeries(s, dates, seed * 1000 + k + 1, 200 + Math.floor(rand() * 2000)));
  series.push(syntheticSeries('NIFTY50', dates, seed * 1000 + 999, 15000));
  return { series, symbols };
}

export function tradesToCsv(trades: readonly Trade[]): string {
  return toCsv(
    ['date', 'symbol', 'side', 'quantity', 'price', 'fees'],
    trades.map((t) => [t.date, t.symbol, t.side, t.quantity, t.price, t.fees]),
  );
}
