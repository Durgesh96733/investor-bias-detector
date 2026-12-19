import type { LedgerResult } from './ledger';
import type { PriceBook } from './prices';
import { MAX_DRIVERS, fmtP, pct, round, scoreFrom, type BiasResult, type Driver } from './result';
import { binomialUpperTail, diffLowerBound, twoProportionZ, wilsonLower, type ZTest } from './stats';
import type { Confidence, Trade } from './types';

export const MIN_ROUND_PRICE = 100;
export const MIN_ROUND_TRADES = 20;
export const MIN_UNDERWATER_SALES = 10;
export const BREAK_EVEN_BAND = 0.02;
export const UNDERWATER_THRESHOLD = 0.02;
export const ROUND_FULL_SCALE = 0.15;
export const BREAK_EVEN_FULL_SCALE = 0.25;

export interface RoundNumberStats {
  multiple: number;
  count: number;
  share: number;
  expected: number;
}

export interface AnchoringDetails {
  /** Price granularity inferred from the file: 1, 0.05 or 0.01. */
  granularity: number;
  eligibleTrades: number;
  round: RoundNumberStats[];
  roundP: number | null;
  roundScore: number | null;
  underwaterSales: number;
  underwaterAtBreakEven: number;
  otherSales: number;
  otherAtBreakEven: number;
  breakEvenShare: number | null;
  otherBreakEvenShare: number | null;
  breakEvenTest: ZTest | null;
  breakEvenScore: number | null;
}

function cents(p: number): number {
  return Math.round(p * 100);
}

export function inferGranularity(prices: readonly number[]): number {
  if (prices.every((p) => cents(p) % 100 === 0)) return 1;
  if (prices.every((p) => cents(p) % 5 === 0)) return 0.05;
  return 0.01;
}

export function isMultipleOf(price: number, m: number): boolean {
  return cents(price) % Math.round(m * 100) === 0;
}

/**
 * Anchoring.
 * (a) Round-number prices: share of trades (price ≥ ₹100) at multiples of 10/50/100
 *     vs the rate expected if prices were spread evenly over the file's price grid
 *     (granularity g ∈ {1, 0.05, 0.01}): expected = g / m.
 * (b) Break-even effect: among positions that had been underwater (a close more than
 *     2% below cost while held), the share sold within ±2% of cost, compared with
 *     the same share for positions that were never underwater.
 */
export function computeAnchoring(
  trades: readonly Trade[],
  ledger: LedgerResult,
  book: PriceBook,
  tick: (s: string, f: number) => void,
): BiasResult<AnchoringDetails> {
  tick('Anchoring', 0);
  const granularity = inferGranularity(trades.map((t) => t.price));
  const eligible = trades.filter((t) => t.price >= MIN_ROUND_PRICE);
  const n = eligible.length;
  const round_: RoundNumberStats[] = [10, 50, 100].map((m) => {
    const count = eligible.filter((t) => isMultipleOf(t.price, m)).length;
    return { multiple: m, count, share: n > 0 ? round(count / n) : 0, expected: round(Math.min(1, granularity / m)) };
  });
  const r10 = round_[0] as RoundNumberStats;
  const roundP = n > 0 ? binomialUpperTail(r10.count, n, r10.expected) : null;
  const roundScore =
    n >= MIN_ROUND_TRADES && r10.expected < 1 ? scoreFrom((wilsonLower(r10.count, n) - r10.expected) / ROUND_FULL_SCALE) : null;

  const drivers: Driver[] = [];
  for (const t of eligible) {
    if (drivers.length >= MAX_DRIVERS / 2) break;
    if (isMultipleOf(t.price, 10))
      drivers.push({ row: t.row, date: t.date, symbol: t.symbol, side: t.side, note: `Round-number price ₹${t.price}` });
  }

  let uw = 0;
  let uwBE = 0;
  let other = 0;
  let otherBE = 0;
  const saleDays = ledger.days.filter((d) => d.sells.length > 0);
  saleDays.forEach((day, idx) => {
    if (idx % 32 === 0) tick('Anchoring', 0.5 + idx / Math.max(1, 2 * saleDays.length));
    const start = day.start;
    if (!start) return;
    const agg = new Map<string, { qty: number; proceeds: number; trade: Trade }>();
    for (const s of day.sells) {
      const a = agg.get(s.trade.symbol) ?? { qty: 0, proceeds: 0, trade: s.trade };
      a.qty += s.trade.quantity;
      a.proceeds += s.proceedsPerShare * s.trade.quantity;
      agg.set(s.trade.symbol, a);
    }
    for (const [sym, a] of agg) {
      const pos = start.get(sym);
      const series = book.get(sym);
      if (!pos || !series) continue;
      const cps = pos.costPerShare;
      // closes from the opening date up to (not including) the sale date
      const endIdx = book.indexAsOf(sym, day.date);
      const lastIdx = endIdx >= 0 && series.dates[endIdx] === day.date ? endIdx - 1 : endIdx;
      let minClose = Number.POSITIVE_INFINITY;
      let seen = 0;
      for (let k = lastIdx; k >= 0; k--) {
        const d = series.dates[k] as string;
        if (d < pos.openDate) break;
        seen++;
        const c = series.close[k] as number;
        if (c < minClose) minClose = c;
      }
      if (seen === 0) continue;
      const px = a.proceeds / a.qty;
      const atBE = Math.abs(px / cps - 1) <= BREAK_EVEN_BAND;
      if (minClose < cps * (1 - UNDERWATER_THRESHOLD)) {
        uw++;
        if (atBE) {
          uwBE++;
          if (drivers.length < MAX_DRIVERS) {
            drivers.push({
              row: a.trade.row,
              date: day.date,
              symbol: sym,
              side: 'SELL',
              note: `Sold at break-even (₹${px.toFixed(2)} vs cost ₹${cps.toFixed(2)}) after being ${pct(1 - minClose / cps)} down`,
            });
          }
        }
      } else {
        other++;
        if (atBE) otherBE++;
      }
    }
  });
  const beShare = uw > 0 ? uwBE / uw : null;
  const otherShare = other > 0 ? otherBE / other : null;
  const beTest = twoProportionZ(uwBE, uw, otherBE, other);
  // With no comparison group, compare against 0 using the Wilson lower bound alone.
  const beDiffLower = other > 0 ? diffLowerBound(uwBE, uw, otherBE, other) : wilsonLower(uwBE, uw);
  const breakEvenScore = uw >= MIN_UNDERWATER_SALES && beDiffLower !== null ? scoreFrom(beDiffLower / BREAK_EVEN_FULL_SCALE) : null;

  const details: AnchoringDetails = {
    granularity,
    eligibleTrades: n,
    round: round_,
    roundP,
    roundScore,
    underwaterSales: uw,
    underwaterAtBreakEven: uwBE,
    otherSales: other,
    otherAtBreakEven: otherBE,
    breakEvenShare: beShare === null ? null : round(beShare),
    otherBreakEvenShare: otherShare === null ? null : round(otherShare),
    breakEvenTest: beTest,
    breakEvenScore,
  };
  const formula = [
    '(a) Round numbers: share of trades with price ≥ ₹100 at multiples of 10, 50, 100',
    'expected share = g / m, where g = price grid of your file (₹1 if all prices are whole rupees, else ₹0.05 or ₹0.01)',
    'significance: exact one-sided binomial test for multiples of 10',
    '(b) Break-even: a position is "underwater" if any close while held was > 2% below cost per share',
    'break-even share = underwater positions sold within ±2% of cost / underwater positions sold; compared with never-underwater positions (two-proportion z-test)',
  ];
  const scoreMapping = `score = the larger of the available parts (either form of anchoring counts). (a) clamp((L₁₀ − expected₁₀) / ${ROUND_FULL_SCALE}, 0, 1) × 100, L₁₀ = one-sided 95% Wilson lower bound of the share [needs ${MIN_ROUND_TRADES}+ trades ≥ ₹100]. (b) clamp(D / ${BREAK_EVEN_FULL_SCALE}, 0, 1) × 100, D = one-sided 95% Newcombe lower bound of (break-even share − comparison share) [needs ${MIN_UNDERWATER_SALES}+ underwater sales]. Lower bounds keep small samples from being over-scored.`;
  const base = { id: 'anchoring' as const, name: 'Anchoring', formula, scoreMapping, details, drivers };
  const parts = [roundScore, breakEvenScore].filter((x): x is number => x !== null);
  if (parts.length === 0) {
    return {
      ...base,
      status: 'insufficient',
      score: null,
      confidence: null,
      headline: 'Insufficient data',
      explanation: `Needs ${MIN_ROUND_TRADES}+ trades priced at ₹100 or more (found ${n}) or ${MIN_UNDERWATER_SALES}+ sales of positions that had been underwater (found ${uw}).`,
    };
  }
  const sample = (roundScore !== null ? n : 0) + (breakEvenScore !== null ? uw * 4 : 0);
  const confidence: Confidence = sample >= 200 ? 'high' : sample >= 60 ? 'medium' : 'low';
  const a =
    roundScore !== null
      ? `${pct(r10.share)} of your trade prices were multiples of ₹10 versus ${pct(r10.expected)} expected (${fmtP(roundP ?? 1)}).`
      : '';
  const b =
    breakEvenScore !== null && beShare !== null
      ? `Of positions that went underwater, ${pct(beShare)} were sold within ±2% of cost${otherShare !== null ? `, versus ${pct(otherShare)} for the rest` : ''}.`
      : '';
  return {
    ...base,
    status: 'ok',
    score: Math.max(...parts),
    confidence,
    headline:
      roundScore !== null && (breakEvenScore === null || roundScore >= breakEvenScore)
        ? `${pct(r10.share)} round-number prices (expected ${pct(r10.expected)})`
        : `${pct(beShare ?? 0)} of underwater positions sold at break-even`,
    explanation: [a, b, 'Fixating on round numbers or on your purchase price is anchoring.'].filter((x) => x !== '').join(' '),
  };
}
