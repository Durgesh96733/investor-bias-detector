import type { LedgerResult } from './ledger';
import type { PriceBook } from './prices';
import { MAX_DRIVERS, fmtP, pct, round, scoreFrom, type BiasResult, type Driver } from './result';
import { twoProportionZ, type ZTest } from './stats';
import type { Confidence } from './types';

export const MIN_SALE_DAYS = 10;
/** DE at or above this maps to a score of 100. */
export const DE_FULL_SCALE = 0.25;

export interface DispositionDay {
  date: string;
  rg: number;
  rl: number;
  pg: number;
  pl: number;
  excluded: number;
}

export interface DispositionDetails {
  saleDays: number;
  rg: number;
  rl: number;
  pg: number;
  pl: number;
  pgr: number | null;
  plr: number | null;
  de: number | null;
  test: ZTest | null;
  /** Paper positions skipped because the date is outside that symbol's price data. */
  excludedPaper: number;
  excludedSymbols: string[];
  /** Sales of shares bought the same day with no position held at the start of the day. */
  intradaySales: number;
  perDay: DispositionDay[];
}

/**
 * Odean (1998). On every day with at least one sale, every position held at the
 * start of the day is classified:
 *  - sold that day   → realized gain (RG) / loss (RL): net sell price vs cost per share
 *  - not sold        → paper gain (PG) / loss (PL): that day's close (last close on or
 *                      before the day) vs cost per share
 * PGR = RG/(RG+PG), PLR = RL/(RL+PL), DE = PGR − PLR. Counts are per position per day.
 */
export function computeDisposition(
  ledger: LedgerResult,
  book: PriceBook,
  tick: (s: string, f: number) => void,
): BiasResult<DispositionDetails> {
  let rg = 0;
  let rl = 0;
  let pg = 0;
  let pl = 0;
  let excludedPaper = 0;
  let intradaySales = 0;
  const excludedSymbols = new Set<string>();
  const perDay: DispositionDay[] = [];
  const drivers: Driver[] = [];
  const saleDayRecords = ledger.days.filter((d) => d.sells.length > 0);

  saleDayRecords.forEach((day, idx) => {
    tick('Disposition effect', idx / Math.max(1, saleDayRecords.length));
    const start = day.start ?? new Map();
    const pnlBySymbol = new Map<string, number>();
    for (const s of day.sells) {
      pnlBySymbol.set(s.trade.symbol, (pnlBySymbol.get(s.trade.symbol) ?? 0) + s.realizedPnl);
    }
    const rec: DispositionDay = { date: day.date, rg: 0, rl: 0, pg: 0, pl: 0, excluded: 0 };
    for (const [sym, pnl] of pnlBySymbol) {
      if (!start.has(sym)) {
        intradaySales++;
        continue;
      }
      if (pnl > 0) rec.rg++;
      else if (pnl < 0) rec.rl++;
      if (drivers.length < MAX_DRIVERS) {
        const t = day.sells.find((s) => s.trade.symbol === sym)?.trade;
        if (t) {
          drivers.push({
            row: t.row,
            date: day.date,
            symbol: sym,
            side: 'SELL',
            note: pnl > 0 ? `Realized gain ₹${pnl.toFixed(2)}` : pnl < 0 ? `Realized loss ₹${(-pnl).toFixed(2)}` : 'Sold at cost',
          });
        }
      }
    }
    for (const [sym, pos] of start) {
      if (pnlBySymbol.has(sym)) continue;
      if (!book.covers(sym, day.date)) {
        rec.excluded++;
        excludedSymbols.add(sym);
        continue;
      }
      const bar = book.asOf(sym, day.date);
      if (!bar) {
        rec.excluded++;
        excludedSymbols.add(sym);
        continue;
      }
      if (bar.close > pos.costPerShare) rec.pg++;
      else if (bar.close < pos.costPerShare) rec.pl++;
    }
    rg += rec.rg;
    rl += rec.rl;
    pg += rec.pg;
    pl += rec.pl;
    excludedPaper += rec.excluded;
    perDay.push(rec);
  });

  const saleDays = saleDayRecords.length;
  const pgr = rg + pg > 0 ? rg / (rg + pg) : null;
  const plr = rl + pl > 0 ? rl / (rl + pl) : null;
  const de = pgr !== null && plr !== null ? pgr - plr : null;
  const test = twoProportionZ(rg, rg + pg, rl, rl + pl);
  const details: DispositionDetails = {
    saleDays,
    rg,
    rl,
    pg,
    pl,
    pgr: pgr === null ? null : round(pgr),
    plr: plr === null ? null : round(plr),
    de: de === null ? null : round(de),
    test,
    excludedPaper,
    excludedSymbols: [...excludedSymbols].sort(),
    intradaySales,
    perDay,
  };
  const formula = [
    'On each day with a sale, for every position held at the start of the day:',
    'sold → realized gain (RG) or loss (RL): net sell price vs cost per share',
    'not sold → paper gain (PG) or loss (PL): last close on or before that day vs cost per share',
    'PGR = RG / (RG + PG),  PLR = RL / (RL + PL),  DE = PGR − PLR',
    'Significance: pooled two-proportion z-test of PGR vs PLR (two-sided)',
  ];
  const scoreMapping = `score = clamp(DE / ${DE_FULL_SCALE}, 0, 1) × 100. DE ≤ 0 → 0; DE ≥ ${DE_FULL_SCALE} → 100 (Odean's US average was about 0.05).`;
  const base = { id: 'disposition' as const, name: 'Disposition effect', formula, scoreMapping, details, drivers };

  if (saleDays < MIN_SALE_DAYS || de === null || pgr === null || plr === null) {
    return {
      ...base,
      status: 'insufficient',
      score: null,
      confidence: null,
      headline: 'Insufficient data',
      explanation:
        saleDays < MIN_SALE_DAYS
          ? `Only ${saleDays} day${saleDays === 1 ? '' : 's'} with a sale; at least ${MIN_SALE_DAYS} are needed to measure the disposition effect.`
          : 'There were no gains or no losses (realized or on paper) on sale days, so PGR or PLR cannot be computed.',
    };
  }
  const confidence: Confidence = saleDays >= 50 && rg + rl >= 50 ? 'high' : saleDays >= 20 ? 'medium' : 'low';
  const sig = test
    ? test.p < 0.05
      ? `The gap is statistically significant (${fmtP(test.p)}).`
      : `The gap is not statistically significant (${fmtP(test.p)}).`
    : '';
  const tendency =
    de > 0.02
      ? 'You tend to lock in winners while holding on to losers — the disposition effect.'
      : de < -0.02
        ? 'You cut losers more readily than you take gains, the opposite of the disposition effect.'
        : 'You realize gains and losses at a similar rate.';
  return {
    ...base,
    status: 'ok',
    score: scoreFrom(de / DE_FULL_SCALE),
    confidence,
    headline: `DE = ${de.toFixed(3)} (PGR ${pct(pgr)} vs PLR ${pct(plr)})`,
    explanation: `On sale days you realized ${pct(pgr)} of available gains but ${pct(plr)} of available losses. ${tendency} ${sig}`.trim(),
  };
}
