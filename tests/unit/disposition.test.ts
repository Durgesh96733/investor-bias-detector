import { describe, expect, it } from 'vitest';
import { computeDisposition } from '../../src/core/disposition';
import { runLedger } from '../../src/core/ledger';
import { compareTrades } from '../../src/core/trades';
import type { Trade } from '../../src/core/types';
import { book, flat, noTick, t, weekdayCalendar } from './helpers';

const cal = weekdayCalendar('2024-01-01', 30);
const d = (i: number) => cal[i] as string;

function scenario(saleDays: number): Trade[] {
  const trades = [t(d(0), 'W', 'BUY', 10, 100), t(d(0), 'L', 'BUY', 10, 100), t(d(0), 'G', 'BUY', 100, 100)];
  for (let k = 1; k <= saleDays; k++) trades.push(t(d(k), 'G', 'SELL', 1, 110));
  return trades.sort(compareTrades);
}
const prices = book(flat('W', cal, 150), flat('L', cal, 50), flat('G', cal, 110));

describe('computeDisposition (Odean)', () => {
  it('counts RG/RL/PG/PL per position per sale day and tests PGR vs PLR', () => {
    const r = computeDisposition(runLedger(scenario(10), 'average'), prices, noTick);
    expect(r.details).toMatchObject({ saleDays: 10, rg: 10, rl: 0, pg: 10, pl: 10, pgr: 0.5, plr: 0, de: 0.5, excludedPaper: 0 });
    expect(r.details.test?.z).toBeCloseTo(2.7386, 3);
    expect(r.details.test?.p).toBeCloseTo(0.00617, 4);
    expect(r.status).toBe('ok');
    expect(r.score).toBe(100);
    expect(r.confidence).toBe('low');
    expect(r.explanation).toMatch(/statistically significant/);
    expect(r.details.perDay[0]).toEqual({ date: d(1), rg: 1, rl: 0, pg: 1, pl: 1, excluded: 0 });
    expect(r.drivers[0]).toMatchObject({ symbol: 'G', side: 'SELL' });
  });

  it('says "Insufficient data" with fewer than 10 sale days', () => {
    const r = computeDisposition(runLedger(scenario(9), 'average'), prices, noTick);
    expect(r.status).toBe('insufficient');
    expect(r.score).toBeNull();
    expect(r.headline).toBe('Insufficient data');
    expect(r.explanation).toMatch(/Only 9 days/);
  });

  it('is insufficient when there are no losses at all', () => {
    const p = book(flat('W', cal, 150), flat('L', cal, 150), flat('G', cal, 110));
    const r = computeDisposition(runLedger(scenario(12), 'average'), p, noTick);
    expect(r.status).toBe('insufficient');
    expect(r.explanation).toMatch(/no gains or no losses/);
  });

  it('excludes paper positions outside the price-data range and says so', () => {
    const short = book(flat('W', cal.slice(0, 5), 150), flat('L', cal, 50), flat('G', cal, 110));
    const r = computeDisposition(runLedger(scenario(10), 'average'), short, noTick);
    expect(r.details.pg).toBe(4);
    expect(r.details.excludedPaper).toBe(6);
    expect(r.details.excludedSymbols).toEqual(['W']);
  });

  it('ignores same-day round trips with no position at the start of the day', () => {
    const trades = [...scenario(10), t(d(3), 'X', 'BUY', 1, 10), t(d(3), 'X', 'SELL', 1, 12)].sort(compareTrades);
    const r = computeDisposition(
      runLedger(trades, 'average'),
      book(flat('W', cal, 150), flat('L', cal, 50), flat('G', cal, 110), flat('X', cal, 11)),
      noTick,
    );
    expect(r.details.intradaySales).toBe(1);
    expect(r.details.rg).toBe(10);
  });

  it('reports the opposite tendency when losers are cut', () => {
    const trades = [t(d(0), 'W', 'BUY', 10, 100), t(d(0), 'G', 'BUY', 100, 100), t(d(0), 'L', 'BUY', 100, 100)];
    for (let k = 1; k <= 12; k++) trades.push(t(d(k), 'L', 'SELL', 1, 50));
    const r = computeDisposition(runLedger(trades.sort(compareTrades), 'average'), prices, noTick);
    expect(r.details.de).toBeLessThan(0);
    expect(r.score).toBe(0);
    expect(r.explanation).toMatch(/opposite of the disposition effect/);
  });
});
