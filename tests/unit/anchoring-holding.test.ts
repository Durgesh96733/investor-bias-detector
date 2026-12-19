import { describe, expect, it } from 'vitest';
import { computeAnchoring, inferGranularity, isMultipleOf } from '../../src/core/anchoring';
import { computeHolding } from '../../src/core/holding';
import { runLedger } from '../../src/core/ledger';
import { compareTrades } from '../../src/core/trades';
import type { Trade } from '../../src/core/types';
import { book, flat, noTick, series, t, weekdayCalendar } from './helpers';

const cal = weekdayCalendar('2023-01-02', 200);
const d = (i: number) => cal[i] as string;

describe('round-number anchoring', () => {
  it('infers the price grid and tests multiples', () => {
    expect(inferGranularity([100, 2500])).toBe(1);
    expect(inferGranularity([100.05, 2500])).toBe(0.05);
    expect(inferGranularity([100.01, 2500])).toBe(0.01);
    expect(isMultipleOf(1500, 100)).toBe(true);
    expect(isMultipleOf(0.1 + 0.2 + 1499.7, 10)).toBe(true);
    expect(isMultipleOf(1510, 50)).toBe(false);
  });

  it('scores round prices high and random prices zero', () => {
    const roundTrades = Array.from({ length: 25 }, (_, k) => t(d(k), 'R', 'BUY', 1, 1000 + 10 * k));
    const r = computeAnchoring(roundTrades, runLedger(roundTrades, 'average'), book(), noTick);
    expect(r.details.granularity).toBe(1);
    expect(r.details.round[0]).toEqual({ multiple: 10, count: 25, share: 1, expected: 0.1 });
    expect(r.details.round[2]?.expected).toBe(0.01);
    expect(r.details.roundP).toBeLessThan(1e-10);
    expect(r.score).toBe(100);
    expect(r.headline).toMatch(/round-number/);

    const rnd = Array.from({ length: 25 }, (_, k) => t(d(k), 'R', 'BUY', 1, 1003.35 + 7.15 * k));
    const q = computeAnchoring(rnd, runLedger(rnd, 'average'), book(), noTick);
    expect(q.details.granularity).toBe(0.05);
    expect(q.score).toBe(0);
  });

  it('ignores cheap stocks and reports insufficient data', () => {
    const cheap = Array.from({ length: 30 }, (_, k) => t(d(k), 'C', 'BUY', 1, 50));
    const r = computeAnchoring(cheap, runLedger(cheap, 'average'), book(), noTick);
    expect(r.details.eligibleTrades).toBe(0);
    expect(r.status).toBe('insufficient');
  });
});

describe('break-even anchoring', () => {
  it('detects underwater positions sold back at cost', () => {
    // U dips 10% then recovers to cost every 10 days; N only rises.
    const uClose = cal.map((_, i) => [100, 95, 90, 95, 100, 100, 100, 100, 100, 100][i % 10] as number);
    const nClose = cal.map((_, i) => 100 + (i % 10) * 3);
    const trades: Trade[] = [];
    for (let c = 0; c < 12; c++) {
      trades.push(t(d(c * 10), 'U', 'BUY', 10, 100.05), t(d(c * 10 + 4), 'U', 'SELL', 10, 100.55));
      trades.push(t(d(c * 10), 'N', 'BUY', 10, 100.05), t(d(c * 10 + 4), 'N', 'SELL', 10, 112.05));
    }
    trades.sort(compareTrades);
    const r = computeAnchoring(trades, runLedger(trades, 'average'), book(series('U', cal, uClose), series('N', cal, nClose)), noTick);
    expect(r.details).toMatchObject({
      underwaterSales: 12,
      underwaterAtBreakEven: 12,
      otherSales: 12,
      otherAtBreakEven: 0,
      breakEvenShare: 1,
      otherBreakEvenShare: 0,
    });
    expect(r.details.breakEvenTest?.p).toBeLessThan(0.001);
    expect(r.details.breakEvenScore).toBe(100);
    expect(r.score).toBe(100);
    expect(r.headline).toMatch(/break-even/);
    expect(r.drivers.some((x) => x.note.includes('break-even'))).toBe(true);
  });
});

describe('computeHolding', () => {
  function trips(winDays: number, lossDays: number, n: number): Trade[] {
    const out: Trade[] = [];
    for (let k = 0; k < n; k++) {
      out.push(t(d(k * 25), `W${k}`, 'BUY', 1, 100), t(d(k * 25 + winDays), `W${k}`, 'SELL', 1, 110));
      out.push(t(d(k * 25), `L${k}`, 'BUY', 1, 100), t(d(k * 25 + lossDays), `L${k}`, 'SELL', 1, 90));
    }
    return out.sort(compareTrades);
  }

  it('compares median holding days of losing vs winning round trips', () => {
    const r = computeHolding(runLedger(trips(3, 15, 6), 'fifo'), noTick);
    expect(r.details).toMatchObject({ winners: 6, losers: 6, breakEven: 0, medianWinDays: 3, medianLossDays: 21 });
    expect(r.details.ratio).toBe(7);
    expect(r.score).toBe(100);
    expect(r.details.test?.p).toBeLessThan(0.01);
    expect(r.drivers[0]?.note).toMatch(/held 21 days/);
  });

  it('scores symmetric holding as zero and needs 5 trips per side', () => {
    expect(computeHolding(runLedger(trips(5, 5, 6), 'fifo'), noTick).score).toBe(0);
    const few = computeHolding(runLedger(trips(3, 15, 4), 'fifo'), noTick);
    expect(few.status).toBe('insufficient');
    expect(few.explanation).toMatch(/found 4 and 4/);
  });

  it('counts break-even trips separately', () => {
    const tr = [t(d(0), 'Z', 'BUY', 1, 100), t(d(1), 'Z', 'SELL', 1, 100)];
    expect(computeHolding(runLedger(tr, 'average'), noTick).details.breakEven).toBe(1);
    expect(flat('Z', cal, 1).symbol).toBe('Z');
  });
});
