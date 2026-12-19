import { describe, expect, it } from 'vitest';
import { computeDisposition } from '../../src/core/disposition';
import { runLedger } from '../../src/core/ledger';
import { book, flat, noTick, series, t, weekdayCalendar } from './helpers';

describe('runLedger cost basis', () => {
  const trades = [
    t('2024-01-01', 'A', 'BUY', 10, 100, 10), // cost 1010 → 101/sh
    t('2024-01-02', 'A', 'BUY', 10, 200, 0), // cost 2000
    t('2024-01-03', 'A', 'SELL', 10, 120, 20), // proceeds 1180
  ];

  it('average cost pools lots', () => {
    const l = runLedger(trades, 'average');
    const sale = l.days[2]?.sells[0];
    expect(sale?.costPerShare).toBeCloseTo(150.5, 10);
    expect(sale?.proceedsPerShare).toBeCloseTo(118, 10);
    expect(sale?.realizedPnl).toBeCloseTo(1180 - 1505, 10);
    expect(l.open.get('A')?.costPerShare).toBeCloseTo(150.5, 10);
    expect(l.days[2]?.start?.get('A')).toEqual({ qty: 20, costPerShare: 150.5, openDate: '2024-01-01' });
    expect(l.days[0]?.start).toBeNull();
  });

  it('FIFO sells the oldest lot first', () => {
    const l = runLedger(trades, 'fifo');
    const sale = l.days[2]?.sells[0];
    expect(sale?.costPerShare).toBeCloseTo(101, 10);
    expect(sale?.realizedPnl).toBeCloseTo(1180 - 1010, 10);
    expect(l.open.get('A')?.costPerShare).toBeCloseTo(200, 10);
  });

  it('records round trips with total P&L, holding days and rows', () => {
    const rt = [t('2024-01-01', 'B', 'BUY', 5, 100), t('2024-01-11', 'B', 'SELL', 2, 90), t('2024-01-21', 'B', 'SELL', 3, 120)];
    for (const m of ['average', 'fifo'] as const) {
      const l = runLedger(rt, m);
      expect(l.roundTrips).toEqual([
        { symbol: 'B', openDate: '2024-01-01', closeDate: '2024-01-21', holdingDays: 20, pnl: -20 + 60, rows: rt.map((x) => x.row) },
      ]);
      expect(l.days[2]?.sells[0]?.closedPosition).toBe(true);
      expect(l.open.size).toBe(0);
    }
  });

  it('reopens a fresh round trip after a full exit', () => {
    const rt = [
      t('2024-01-01', 'C', 'BUY', 1, 10),
      t('2024-01-02', 'C', 'SELL', 1, 12),
      t('2024-01-05', 'C', 'BUY', 1, 10),
      t('2024-01-09', 'C', 'SELL', 1, 8),
    ];
    const l = runLedger(rt, 'fifo');
    expect(l.roundTrips.map((r) => [r.openDate, r.pnl])).toEqual([
      ['2024-01-01', 2],
      ['2024-01-05', -2],
    ]);
  });

  it('throws on an oversell (prepareTrades must run first)', () => {
    expect(() => runLedger([t('2024-01-01', 'D', 'SELL', 1, 1)], 'average')).toThrow(/oversell/);
  });
});

describe('FIFO vs average cost changes disposition results', () => {
  it('classifies the same trades differently', () => {
    const cal = weekdayCalendar('2024-01-01', 40);
    const trades = [
      t(cal[0] as string, 'A', 'BUY', 10, 100),
      t(cal[1] as string, 'A', 'BUY', 10, 200),
      t(cal[2] as string, 'A', 'SELL', 10, 120), // avg: loss (cost 150); FIFO: gain (cost 100)
      t(cal[0] as string, 'S', 'BUY', 100, 100),
    ];
    // 10 more sale days selling S at a gain; A stays held with close 170 (avg: paper gain; FIFO: paper loss vs 200)
    for (let k = 3; k < 13; k++) trades.push(t(cal[k] as string, 'S', 'SELL', 1, 110));
    trades.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.side === 'BUY' ? -1 : 1));
    const b = book(
      series(
        'A',
        cal,
        cal.map((_, i) => (i < 3 ? 150 : 170)),
      ),
      flat('S', cal, 110),
    );
    const avg = computeDisposition(runLedger(trades, 'average'), b, noTick).details;
    const fifo = computeDisposition(runLedger(trades, 'fifo'), b, noTick).details;
    expect(avg).toMatchObject({ rg: 10, rl: 1, pg: 11, pl: 0 });
    expect(fifo).toMatchObject({ rg: 11, rl: 0, pg: 1, pl: 10 });
    expect(avg.de).not.toEqual(fifo.de);
  });
});
