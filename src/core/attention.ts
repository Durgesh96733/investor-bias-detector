import { addCalendarDays, daysBetween } from './dates';
import type { PriceBook } from './prices';
import { MAX_DRIVERS, fmtP, pct, round, scoreFrom, type BiasResult, type Driver } from './result';
import { binomialUpperTail, oneProportionZ, percentileSorted, wilsonLower, type ZTest } from './stats';
import type { Confidence, PriceSeries, Trade } from './types';

export const RETURN_WINDOW = 252;
export const MIN_RETURN_HISTORY = 60;
export const VOLUME_WINDOW = 20;
export const VOLUME_MULTIPLE = 2;
export const MAX_SIGNAL_GAP_DAYS = 7;
export const MIN_ELIGIBLE_BUYS = 10;
export const EXCESS_FULL_SCALE = 0.25;

export interface AttentionDetails {
  buyEvents: number;
  eligible: number;
  flagged: number;
  flaggedByReturn: number;
  flaggedByVolume: number;
  share: number | null;
  /** One-sided 95% Wilson lower bound of the share (used for the score). */
  shareLower: number | null;
  /** Empirical base rate: share of all eligible days on which the same stocks had an attention signal. */
  baseRate: number | null;
  nominalRate: number;
  oneSidedP: number | null;
  test: ZTest | null;
  excluded: number;
}

interface Signal {
  top: boolean;
  spike: boolean;
  absReturn: number;
  volRatio: number | null;
}

/** Attention signal on series index i, using only bars at or before i. */
export function attentionSignal(s: PriceSeries, i: number): Signal | null {
  if (i < MIN_RETURN_HISTORY || i < VOLUME_WINDOW || i >= s.dates.length) return null;
  const absR = (k: number) => Math.abs((s.close[k] as number) / (s.close[k - 1] as number) - 1);
  const from = Math.max(1, i - RETURN_WINDOW + 1);
  const window: number[] = [];
  for (let k = from; k <= i; k++) window.push(absR(k));
  window.sort((a, b) => a - b);
  const threshold = percentileSorted(window, 0.9);
  const r = absR(i);
  let volSum = 0;
  for (let k = i - VOLUME_WINDOW; k < i; k++) volSum += s.volume[k] as number;
  const avgVol = volSum / VOLUME_WINDOW;
  const v = s.volume[i] as number;
  const volRatio = avgVol > 0 ? v / avgVol : null;
  return { top: r >= threshold, spike: volRatio !== null && volRatio > VOLUME_MULTIPLE, absReturn: r, volRatio };
}

function lowerBound(sorted: number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] as number) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * attentionSignal for every index of a series in one pass, using a sliding
 * sorted window (same definition and same numbers as attentionSignal).
 */
export function signalTable(s: PriceSeries): (Signal | null)[] {
  const n = s.dates.length;
  const out: (Signal | null)[] = new Array<Signal | null>(n).fill(null);
  const absR = (k: number) => Math.abs((s.close[k] as number) / (s.close[k - 1] as number) - 1);
  const window: number[] = [];
  for (let i = 1; i < n; i++) {
    const r = absR(i);
    window.splice(lowerBound(window, r), 0, r);
    const drop = i - RETURN_WINDOW;
    if (drop >= 1) window.splice(lowerBound(window, absR(drop)), 1);
    if (i < MIN_RETURN_HISTORY || i < VOLUME_WINDOW) continue;
    const threshold = percentileSorted(window, 0.9);
    let volSum = 0;
    for (let k = i - VOLUME_WINDOW; k < i; k++) volSum += s.volume[k] as number;
    const avgVol = volSum / VOLUME_WINDOW;
    const v = s.volume[i] as number;
    const volRatio = avgVol > 0 ? v / avgVol : null;
    out[i] = { top: r >= threshold, spike: volRatio !== null && volRatio > VOLUME_MULTIPLE, absReturn: r, volRatio };
  }
  return out;
}

/** Index of the last bar strictly before `date`, or −1. */
function signalIndex(book: PriceBook, s: PriceSeries, date: string): number {
  let i = book.indexAsOf(s.symbol, date);
  if (i >= 0 && s.dates[i] === date) i--;
  return i;
}

/**
 * Attention-driven buying (Barber & Odean 2008). A buy on day B is an attention
 * buy if, on the previous trading day S, the stock's absolute return was in the top
 * decile of its own trailing 252-day absolute returns (ending at S), or its volume
 * exceeded 2× the average of the 20 days before S. Only data up to S is used.
 */
export function computeAttention(
  trades: readonly Trade[],
  book: PriceBook,
  tick: (s: string, f: number) => void,
): BiasResult<AttentionDetails> {
  const events = new Map<string, Trade>();
  for (const t of trades) if (t.side === 'BUY' && !events.has(`${t.symbol}|${t.date}`)) events.set(`${t.symbol}|${t.date}`, t);
  const firstDate = trades[0]?.date ?? '';
  const lastDate = trades[trades.length - 1]?.date ?? '';

  const tables = new Map<string, (Signal | null)[]>();
  const tableFor = (s: PriceSeries) => {
    let tb = tables.get(s.symbol);
    if (!tb) {
      tb = signalTable(s);
      tables.set(s.symbol, tb);
    }
    return tb;
  };
  const baseCache = new Map<string, number | null>();
  const baseRateFor = (s: PriceSeries): number | null => {
    const cached = baseCache.get(s.symbol);
    if (cached !== undefined) return cached;
    const from = addCalendarDays(firstDate, -365);
    const tb = tableFor(s);
    let n = 0;
    let k = 0;
    for (let i = MIN_RETURN_HISTORY; i < s.dates.length; i++) {
      const d = s.dates[i] as string;
      if (d < from) continue;
      if (d >= lastDate) break;
      const sig = tb[i];
      if (!sig) continue;
      n++;
      if (sig.top || sig.spike) k++;
    }
    const rate = n >= 30 ? k / n : null;
    baseCache.set(s.symbol, rate);
    return rate;
  };

  let eligible = 0;
  let flagged = 0;
  let byReturn = 0;
  let byVolume = 0;
  let excluded = 0;
  let expectedSum = 0;
  const drivers: Driver[] = [];
  let idx = 0;
  for (const t of events.values()) {
    if (idx++ % 16 === 0) tick('Attention buying', idx / events.size);
    const s = book.get(t.symbol);
    if (!s) {
      excluded++;
      continue;
    }
    const i = signalIndex(book, s, t.date);
    if (i < 0 || daysBetween(s.dates[i] as string, t.date) > MAX_SIGNAL_GAP_DAYS) {
      excluded++;
      continue;
    }
    const sig = tableFor(s)[i] ?? null;
    const p = baseRateFor(s);
    if (!sig || p === null) {
      excluded++;
      continue;
    }
    eligible++;
    expectedSum += p;
    if (sig.top) byReturn++;
    if (sig.spike) byVolume++;
    if (sig.top || sig.spike) {
      flagged++;
      if (drivers.length < MAX_DRIVERS) {
        const why = [
          sig.top ? `top-decile move (${pct(sig.absReturn)}) on ${s.dates[i] as string}` : '',
          sig.spike && sig.volRatio !== null ? `volume ${sig.volRatio.toFixed(1)}× its 20-day average` : '',
        ]
          .filter(Boolean)
          .join('; ');
        drivers.push({ row: t.row, date: t.date, symbol: t.symbol, side: 'BUY', note: `Bought after ${why}` });
      }
    }
  }

  const share = eligible > 0 ? flagged / eligible : null;
  const baseRate = eligible > 0 ? expectedSum / eligible : null;
  const oneSidedP = baseRate !== null ? binomialUpperTail(flagged, eligible, baseRate) : null;
  const test = baseRate !== null ? oneProportionZ(flagged, eligible, baseRate) : null;
  const details: AttentionDetails = {
    buyEvents: events.size,
    eligible,
    flagged,
    flaggedByReturn: byReturn,
    flaggedByVolume: byVolume,
    share: share === null ? null : round(share),
    shareLower: eligible > 0 ? round(wilsonLower(flagged, eligible)) : null,
    baseRate: baseRate === null ? null : round(baseRate),
    nominalRate: 0.1,
    oneSidedP,
    test,
    excluded,
  };
  const formula = [
    'Signal day S = last trading day before the buy date B',
    '|r_S| in the top decile (≥ 90th percentile) of the stock’s own |daily returns| over the 252 days ending at S, OR',
    'volume_S > 2 × average volume of the 20 days before S',
    'Attention share = attention buys / eligible buys (one count per stock per buy day)',
    'Base rate = share of all days (from a year before your first trade) on which the same stocks had a signal; the return test alone is ~10% by construction',
    'Significance: exact one-sided binomial test of the share vs the base rate',
  ];
  const scoreMapping = `score = clamp((L − base rate) / ${EXCESS_FULL_SCALE}, 0, 1) × 100, where L is the one-sided 95% Wilson lower bound of the share (small samples are not over-scored).`;
  const base = { id: 'attention' as const, name: 'Attention / herding buying', formula, scoreMapping, details, drivers };
  if (eligible < MIN_ELIGIBLE_BUYS || share === null || baseRate === null) {
    return {
      ...base,
      status: 'insufficient',
      score: null,
      confidence: null,
      headline: 'Insufficient data',
      explanation: `Only ${eligible} buy${eligible === 1 ? '' : 's'} had enough price history (60+ trading days) to test; at least ${MIN_ELIGIBLE_BUYS} are needed.${excluded > 0 ? ` ${excluded} buy day(s) lacked price data.` : ''}`,
    };
  }
  const confidence: Confidence = eligible >= 100 ? 'high' : eligible >= 30 ? 'medium' : 'low';
  const sig =
    oneSidedP !== null && oneSidedP < 0.05
      ? `That is significantly above the base rate (${fmtP(oneSidedP)}).`
      : `That is not significantly above the base rate (${fmtP(oneSidedP ?? 1)}).`;
  return {
    ...base,
    status: 'ok',
    score: scoreFrom((wilsonLower(flagged, eligible) - baseRate) / EXCESS_FULL_SCALE),
    confidence,
    headline: `${pct(share)} of buys followed an attention day (base rate ${pct(baseRate)})`,
    explanation: `${pct(share)} of your buys came the day after a stock made an unusually big move or traded on unusually high volume, versus ${pct(baseRate)} expected by chance. ${sig} Buying what is in the news tends to mean buying after the move.`,
  };
}
