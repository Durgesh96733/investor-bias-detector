import type { LedgerResult, RoundTrip } from './ledger';
import { MAX_DRIVERS, fmtP, round, scoreFrom, type BiasResult, type Driver } from './result';
import { mannWhitney, median, type ZTest } from './stats';
import type { Confidence } from './types';

export const MIN_TRIPS_PER_GROUP = 5;
/** Losers held this many times longer than winners maps to a score of 100. */
export const RATIO_FULL_SCALE = 3;

export interface HoldingDetails {
  winners: number;
  losers: number;
  breakEven: number;
  medianWinDays: number | null;
  medianLossDays: number | null;
  ratio: number | null;
  test: ZTest | null;
  trips: RoundTrip[];
}

/**
 * Holding-period asymmetry. A round trip runs from the buy that opens a position
 * (0 → >0 shares) to the sell that closes it (→ 0). Its P&L is the sum of realized
 * P&L (net of all fees). Compare median calendar days held for losing vs winning trips.
 */
export function computeHolding(ledger: LedgerResult, tick: (s: string, f: number) => void): BiasResult<HoldingDetails> {
  tick('Holding periods', 0);
  const wins = ledger.roundTrips.filter((t) => t.pnl > 0);
  const losses = ledger.roundTrips.filter((t) => t.pnl < 0);
  const medW = median(wins.map((t) => t.holdingDays));
  const medL = median(losses.map((t) => t.holdingDays));
  const ratio = medW !== null && medL !== null ? medL / Math.max(medW, 1) : null;
  const test = mannWhitney(
    losses.map((t) => t.holdingDays),
    wins.map((t) => t.holdingDays),
  );
  const details: HoldingDetails = {
    winners: wins.length,
    losers: losses.length,
    breakEven: ledger.roundTrips.length - wins.length - losses.length,
    medianWinDays: medW,
    medianLossDays: medL,
    ratio: ratio === null ? null : round(ratio, 3),
    test,
    trips: ledger.roundTrips,
  };
  const drivers: Driver[] = [...losses]
    .sort((a, b) => b.holdingDays - a.holdingDays)
    .slice(0, MAX_DRIVERS)
    .map((t) => ({
      row: t.rows[t.rows.length - 1] as number,
      date: t.closeDate,
      symbol: t.symbol,
      side: 'SELL' as const,
      note: `Loss of ₹${t.pnl.toFixed(2)} held ${t.holdingDays} days (opened ${t.openDate})`,
    }));
  const formula = [
    'Round trip = from the buy that opens a position to the sell that closes it',
    'Win/loss = sign of total realized P&L for the trip (after all fees)',
    'ratio = median days held (losing trips) / max(median days held (winning trips), 1)',
    'Significance: Mann–Whitney U test (two-sided) on days held',
  ];
  const scoreMapping = `score = clamp((ratio − 1) / ${RATIO_FULL_SCALE - 1}, 0, 1) × 100. Equal holding → 0; losers held ${RATIO_FULL_SCALE}× longer → 100.`;
  const base = { id: 'holding' as const, name: 'Holding-period asymmetry', formula, scoreMapping, details, drivers };
  if (wins.length < MIN_TRIPS_PER_GROUP || losses.length < MIN_TRIPS_PER_GROUP || ratio === null || medW === null || medL === null) {
    return {
      ...base,
      status: 'insufficient',
      score: null,
      confidence: null,
      headline: 'Insufficient data',
      explanation: `Needs at least ${MIN_TRIPS_PER_GROUP} winning and ${MIN_TRIPS_PER_GROUP} losing completed round trips (found ${wins.length} and ${losses.length}).`,
    };
  }
  const minGroup = Math.min(wins.length, losses.length);
  const confidence: Confidence = minGroup >= 40 ? 'high' : minGroup >= 15 ? 'medium' : 'low';
  const sig = test
    ? test.p < 0.05
      ? `The difference is statistically significant (${fmtP(test.p)}).`
      : `The difference is not statistically significant (${fmtP(test.p)}).`
    : '';
  return {
    ...base,
    status: 'ok',
    score: scoreFrom((ratio - 1) / (RATIO_FULL_SCALE - 1)),
    confidence,
    headline: `Losers held ${medL} days vs winners ${medW} days (median)`,
    explanation:
      `Your losing round trips lasted a median ${medL} days versus ${medW} days for winners. ${ratio > 1.2 ? 'Holding losers longer than winners is consistent with hoping to "get back to even".' : 'You do not hold losers noticeably longer than winners.'} ${sig}`.trim(),
  };
}
