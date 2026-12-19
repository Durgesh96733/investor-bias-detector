import { describe, expect, it } from 'vitest';
import { attentionSignal, computeAttention, signalTable } from '../../src/core/attention';
import { mulberry32 } from '../../src/core/sampleGen';
import { compareTrades } from '../../src/core/trades';
import type { PriceSeries } from '../../src/core/types';
import { book, noTick, t, weekdayCalendar } from './helpers';

const cal = weekdayCalendar('2023-01-02', 400);
const BIG = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190];

function makeSeries(): PriceSeries {
  const rand = mulberry32(5);
  const close: number[] = [];
  const volume: number[] = [];
  let p = 1000;
  for (let i = 0; i < cal.length; i++) {
    if (i > 0) p *= BIG.includes(i) ? 1.08 : 1 + (rand() - 0.5) * 0.02;
    close.push(p);
    volume.push(i === 300 ? 5000 : 1000);
  }
  return { symbol: 'HOT', dates: cal, close, volume };
}
const HOT = makeSeries();

describe('attentionSignal', () => {
  it('flags top-decile absolute returns and volume spikes', () => {
    expect(attentionSignal(HOT, 100)?.top).toBe(true);
    expect(attentionSignal(HOT, 300)?.spike).toBe(true);
    expect(attentionSignal(HOT, 300)?.volRatio).toBeCloseTo(5, 6);
    expect(attentionSignal(HOT, 30)).toBeNull(); // < 60 days of history
    expect(attentionSignal(HOT, 9999)).toBeNull();
  });

  it('uses only data up to the signal day (no look-ahead)', () => {
    for (const i of [100, 150, 250, 300, 350]) {
      const poisoned: PriceSeries = {
        ...HOT,
        close: HOT.close.map((c, k) => (k > i ? c * (k % 2 ? 50 : 0.02) : c)),
        volume: HOT.volume.map((v, k) => (k > i ? v * 1000 : v)),
      };
      expect(attentionSignal(poisoned, i)).toEqual(attentionSignal(HOT, i));
    }
  });

  it('the one-pass signal table matches the direct definition at every index', () => {
    const table = signalTable(HOT);
    for (let i = 0; i < HOT.dates.length; i++) expect(table[i]).toEqual(attentionSignal(HOT, i));
  });

  it('treats zero average volume as no spike', () => {
    const s = { ...HOT, volume: HOT.volume.map(() => 0) };
    expect(attentionSignal(s, 300)?.spike).toBe(false);
    expect(attentionSignal(s, 300)?.volRatio).toBeNull();
  });
});

describe('computeAttention', () => {
  it('detects buys made the day after attention events', () => {
    const trades = [...BIG.map((i) => t(cal[i + 1] as string, 'HOT', 'BUY', 1, 1000)), t(cal[301] as string, 'HOT', 'BUY', 1, 1000)];
    const r = computeAttention(trades, book(HOT), noTick);
    expect(r.details).toMatchObject({ buyEvents: 11, eligible: 11, flagged: 11, flaggedByReturn: 10, flaggedByVolume: 1, share: 1 });
    expect(r.details.baseRate).toBeGreaterThan(0.05);
    expect(r.details.baseRate).toBeLessThan(0.2);
    expect(r.details.oneSidedP).toBeLessThan(0.001);
    expect(r.status).toBe('ok');
    expect(r.score).toBeGreaterThan(80);
    expect(r.drivers[0]?.note).toMatch(/top-decile move/);
  });

  it('scores ordinary buys near zero', () => {
    const quiet = [205, 215, 225, 235, 245, 255, 265, 275, 285, 295, 305, 315].map((i) => t(cal[i] as string, 'HOT', 'BUY', 1, 1000));
    const r = computeAttention(quiet, book(HOT), noTick);
    expect(r.status).toBe('ok');
    expect(r.score).toBeLessThan(20);
    expect(r.explanation).toMatch(/not significantly/);
  });

  it('excludes buys without price data, history or a recent bar; reports insufficient data', () => {
    const trades = [
      t(cal[10] as string, 'HOT', 'BUY', 1, 1000), // < 60 days history
      t('2030-01-01', 'HOT', 'BUY', 1, 1000), // stale: last bar long before
      t('2022-01-03', 'HOT', 'BUY', 1, 1000), // before data
      t(cal[200] as string, 'NODATA', 'BUY', 1, 10),
      t(cal[200] as string, 'NODATA', 'BUY', 2, 10), // same stock/day counted once
    ].sort(compareTrades);
    const r = computeAttention(trades, book(HOT), noTick);
    expect(r.details.buyEvents).toBe(4);
    expect(r.details.excluded).toBe(4);
    expect(r.status).toBe('insufficient');
    expect(r.explanation).toMatch(/lacked price data/);
  });
});
