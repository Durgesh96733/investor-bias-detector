import { daysBetween } from './dates';
import type { PriceBook } from './prices';
import { MAX_DRIVERS, pct, round, scoreFrom, type BiasResult, type Driver } from './result';
import type { Confidence, Trade } from './types';

export const MIN_TRADES = 5;
export const MIN_PERIOD_DAYS = 30;
export const TURNOVER_FULL_SCALE = 3; // 300 % a year
export const SHORTFALL_FULL_SCALE = 0.1; // 10 pp a year

export interface EquityPoint {
  date: string;
  value: number;
  /** Cumulative time-weighted return after fees. */
  net: number;
  /** Cumulative return of holding the starting portfolio. */
  buyHold: number | null;
  /** Cumulative NIFTY 50 return. */
  nifty: number | null;
}

export interface OverconfidenceDetails {
  start: string;
  end: string;
  periodDays: number;
  trades: number;
  buyValue: number;
  sellValue: number;
  averagePortfolioValue: number;
  turnoverPeriod: number;
  turnoverAnnual: number;
  netReturn: number;
  grossReturn: number;
  netReturnAnnual: number;
  buyHoldReturn: number | null;
  buyHoldReturnAnnual: number | null;
  niftyReturn: number | null;
  niftyReturnAnnual: number | null;
  totalFees: number;
  feeDrag: number;
  feesPctOfCapitalAnnual: number;
  shortfallAnnual: number | null;
  /** Symbols valued at their last trade price because no market price was available. */
  markedAtTradePrice: string[];
  equity: EquityPoint[];
}

function annualize(r: number, days: number): number {
  return days >= MIN_PERIOD_DAYS ? Math.pow(1 + r, 365.25 / days) - 1 : r;
}

/**
 * Overtrading / overconfidence (Barber & Odean 2000).
 * Daily valuation over every trading day between the first and last trade.
 * Daily return r_t = (V_t + S_t − B_t − V_{t−1}) / (V_{t−1} + B_t), where B_t is
 * cash spent on buys (incl. fees) and S_t is cash received from sells (net of fees);
 * net return = ∏(1 + r_t) − 1 (time-weighted). Gross return repeats this with fees = 0.
 */
export function computeOverconfidence(
  trades: readonly Trade[],
  book: PriceBook,
  indexSymbol: string,
  tick: (s: string, f: number) => void,
): BiasResult<OverconfidenceDetails> {
  const first = trades[0];
  const last = trades[trades.length - 1];
  const formula = [
    'Daily return r_t = (V_t + S_t − B_t − V_{t−1}) / (V_{t−1} + B_t)',
    'V = holdings × close (last close on or before the day); B = buy cash incl. fees; S = sell cash net of fees',
    'Net return = ∏(1 + r_t) − 1 (time-weighted); gross return repeats it with fees = 0',
    'Turnover = ((Σ buys + Σ sells) / 2) / average portfolio value;  annualized × 365.25 / days',
    'Buy-and-hold = portfolio held at the close of the first trade day, kept unchanged to the last trade day',
    'NIFTY 50 = index close on the last trade day / close on the first trade day − 1',
  ];
  const scoreMapping = `score = 60 × clamp(annual turnover / ${TURNOVER_FULL_SCALE * 100}%, 0, 1) + 40 × clamp(annual shortfall vs buy-and-hold / ${SHORTFALL_FULL_SCALE * 100} pp, 0, 1).`;

  const empty: OverconfidenceDetails = {
    start: first?.date ?? '',
    end: last?.date ?? '',
    periodDays: 0,
    trades: trades.length,
    buyValue: 0,
    sellValue: 0,
    averagePortfolioValue: 0,
    turnoverPeriod: 0,
    turnoverAnnual: 0,
    netReturn: 0,
    grossReturn: 0,
    netReturnAnnual: 0,
    buyHoldReturn: null,
    buyHoldReturnAnnual: null,
    niftyReturn: null,
    niftyReturnAnnual: null,
    totalFees: 0,
    feeDrag: 0,
    feesPctOfCapitalAnnual: 0,
    shortfallAnnual: null,
    markedAtTradePrice: [],
    equity: [],
  };
  const base = { id: 'overconfidence' as const, name: 'Overconfidence / overtrading', formula, scoreMapping };
  if (!first || !last) {
    return {
      ...base,
      status: 'insufficient',
      score: null,
      confidence: null,
      headline: 'Insufficient data',
      explanation: 'No trades.',
      details: empty,
      drivers: [],
    };
  }
  const start = first.date;
  const end = last.date;
  const periodDays = daysBetween(start, end);

  // Trading calendar: every price date in [start, end] for traded symbols + index, plus trade dates.
  const symbols = [...new Set(trades.map((t) => t.symbol))];
  const cal = new Set<string>(trades.map((t) => t.date));
  for (const sym of [...symbols, indexSymbol]) {
    const s = book.get(sym);
    if (!s) continue;
    const from = book.indexAsOf(sym, start);
    for (let k = Math.max(0, from); k < s.dates.length; k++) {
      const d = s.dates[k] as string;
      if (d > end) break;
      if (d >= start) cal.add(d);
    }
  }
  const dates = [...cal].sort();

  const qty = new Map<string, number>();
  const lastTradePrice = new Map<string, number>();
  const marked = new Set<string>();
  const mark = (sym: string, d: string): number => {
    if (book.covers(sym, d)) {
      const bar = book.asOf(sym, d);
      if (bar) return bar.close;
    }
    marked.add(sym);
    return lastTradePrice.get(sym) ?? 0;
  };
  const value = (d: string): number => {
    let v = 0;
    for (const [sym, q] of qty) if (q > 0) v += q * mark(sym, d);
    return v;
  };

  let ti = 0;
  let prevV = 0;
  let net = 1;
  let gross = 1;
  let sumV = 0;
  let buyValue = 0;
  let sellValue = 0;
  let totalFees = 0;
  const equity: EquityPoint[] = [];
  let startQty: Map<string, number> | null = null;
  let startBase = 0;
  const niftyStart = book.covers(indexSymbol, start) ? book.asOf(indexSymbol, start) : null;

  for (let di = 0; di < dates.length; di++) {
    const d = dates[di] as string;
    if (di % 32 === 0) tick('Overconfidence', di / dates.length);
    let bNet = 0;
    let sNet = 0;
    let bGross = 0;
    let sGross = 0;
    const d0Cost = new Map<string, { qty: number; cost: number }>();
    while (ti < trades.length && (trades[ti] as Trade).date === d) {
      const t = trades[ti] as Trade;
      const v = t.quantity * t.price;
      totalFees += t.fees;
      lastTradePrice.set(t.symbol, t.price);
      if (t.side === 'BUY') {
        bNet += v + t.fees;
        bGross += v;
        buyValue += v;
        qty.set(t.symbol, (qty.get(t.symbol) ?? 0) + t.quantity);
        if (d === start) {
          const c = d0Cost.get(t.symbol) ?? { qty: 0, cost: 0 };
          d0Cost.set(t.symbol, { qty: c.qty + t.quantity, cost: c.cost + v + t.fees });
        }
      } else {
        sNet += v - t.fees;
        sGross += v;
        sellValue += v;
        qty.set(t.symbol, (qty.get(t.symbol) ?? 0) - t.quantity);
      }
      ti++;
    }
    const V = value(d);
    if (d === start) {
      startQty = new Map([...qty].filter(([, q]) => q > 0));
      for (const [sym, q] of startQty) {
        const c = d0Cost.get(sym);
        if (c && c.qty > 0) startBase += (q * c.cost) / c.qty;
      }
    }
    const denNet = prevV + bNet;
    const denGross = prevV + bGross;
    if (denNet > 0) net *= 1 + (V + sNet - bNet - prevV) / denNet;
    if (denGross > 0) gross *= 1 + (V + sGross - bGross - prevV) / denGross;
    sumV += V;
    prevV = V;

    let bh: number | null = null;
    if (startQty && startBase > 0) {
      let v = 0;
      for (const [sym, q] of startQty) v += q * mark(sym, d);
      bh = v / startBase - 1;
    }
    let nifty: number | null = null;
    if (niftyStart && book.covers(indexSymbol, d)) {
      const bar = book.asOf(indexSymbol, d);
      if (bar) nifty = bar.close / niftyStart.close - 1;
    }
    equity.push({
      date: d,
      value: round(V, 2),
      net: round(net - 1, 6),
      buyHold: bh === null ? null : round(bh, 6),
      nifty: nifty === null ? null : round(nifty, 6),
    });
  }

  const avgV = dates.length > 0 ? sumV / dates.length : 0;
  const factor = periodDays > 0 ? 365.25 / periodDays : 0;
  const netReturn = net - 1;
  const grossReturn = gross - 1;
  const lastPoint = equity[equity.length - 1];
  const buyHoldReturn = lastPoint?.buyHold ?? null;
  const niftyReturn = lastPoint?.nifty ?? null;
  const turnoverPeriod = avgV > 0 ? (buyValue + sellValue) / 2 / avgV : 0;
  const netAnnual = annualize(netReturn, periodDays);
  const bhAnnual = buyHoldReturn === null ? null : annualize(buyHoldReturn, periodDays);
  const shortfallAnnual = bhAnnual === null ? null : bhAnnual - netAnnual;

  const details: OverconfidenceDetails = {
    start,
    end,
    periodDays,
    trades: trades.length,
    buyValue: round(buyValue, 2),
    sellValue: round(sellValue, 2),
    averagePortfolioValue: round(avgV, 2),
    turnoverPeriod: round(turnoverPeriod),
    turnoverAnnual: round(turnoverPeriod * factor),
    netReturn: round(netReturn, 6),
    grossReturn: round(grossReturn, 6),
    netReturnAnnual: round(netAnnual, 6),
    buyHoldReturn,
    buyHoldReturnAnnual: bhAnnual === null ? null : round(bhAnnual, 6),
    niftyReturn,
    niftyReturnAnnual: niftyReturn === null ? null : round(annualize(niftyReturn, periodDays), 6),
    totalFees: round(totalFees, 2),
    feeDrag: round(grossReturn - netReturn, 6),
    feesPctOfCapitalAnnual: avgV > 0 ? round((totalFees / avgV) * factor, 6) : 0,
    shortfallAnnual: shortfallAnnual === null ? null : round(shortfallAnnual, 6),
    markedAtTradePrice: [...marked].sort(),
    equity,
  };

  const drivers: Driver[] = [...trades]
    .sort((a, b) => b.quantity * b.price - a.quantity * a.price)
    .slice(0, Math.min(MAX_DRIVERS, 50))
    .map((t) => ({
      row: t.row,
      date: t.date,
      symbol: t.symbol,
      side: t.side,
      note: `₹${(t.quantity * t.price).toFixed(2)} traded, fees ₹${t.fees.toFixed(2)}`,
    }));

  if (trades.length < MIN_TRADES || periodDays < MIN_PERIOD_DAYS || avgV <= 0) {
    return {
      ...base,
      status: 'insufficient',
      score: null,
      confidence: null,
      headline: 'Insufficient data',
      explanation: `Needs at least ${MIN_TRADES} trades spanning ${MIN_PERIOD_DAYS}+ days (found ${trades.length} trades over ${periodDays} days).`,
      details,
      drivers,
    };
  }
  const turnoverPart = Math.min(details.turnoverAnnual / TURNOVER_FULL_SCALE, 1);
  const shortfallPart = shortfallAnnual === null ? 0 : Math.max(0, Math.min(shortfallAnnual / SHORTFALL_FULL_SCALE, 1));
  const confidence: Confidence =
    trades.length >= 100 && periodDays >= 365 ? 'high' : trades.length >= 20 && periodDays >= 90 ? 'medium' : 'low';
  const vsBh =
    shortfallAnnual === null
      ? 'A buy-and-hold comparison was not possible.'
      : Math.abs(shortfallAnnual) < 0.005
        ? 'Simply holding your starting portfolio would have earned about the same.'
        : shortfallAnnual > 0
          ? `Simply holding your starting portfolio would have earned ${pct(shortfallAnnual)} a year more.`
          : `Your trading beat holding the starting portfolio by ${pct(-shortfallAnnual)} a year.`;
  return {
    ...base,
    status: 'ok',
    score: scoreFrom(0.6 * turnoverPart + 0.4 * shortfallPart),
    confidence,
    headline: `Turnover ${pct(details.turnoverAnnual, 0)} a year; fees ₹${details.totalFees.toLocaleString('en-IN')}`,
    explanation: `You turned over about ${pct(details.turnoverAnnual, 0)} of your portfolio per year and paid ₹${details.totalFees.toLocaleString('en-IN')} in fees (${pct(details.feeDrag, 2)} of return). ${vsBh}${details.turnoverAnnual >= 1 ? ' Trading this often is a classic sign of overconfidence.' : ''}`,
    details,
    drivers,
  };
}
