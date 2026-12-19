import { describe, expect, it } from 'vitest';
import { computeOverconfidence } from '../../src/core/overconfidence';
import { book, flat, noTick, series, t, weekdayCalendar } from './helpers';

describe('computeOverconfidence', () => {
  const dates = ['2024-01-01', '2024-01-02', '2024-01-03'];
  const X = series('X', dates, [100, 110, 121]);
  const N = series('NIFTY50', dates, [1000, 1050, 1100]);

  it('computes time-weighted return, fees, turnover, buy-and-hold and NIFTY (hand-checked)', () => {
    const trades = [t('2024-01-01', 'X', 'BUY', 10, 100, 10), t('2024-01-03', 'X', 'SELL', 10, 121, 0)];
    const r = computeOverconfidence(trades, book(X, N), 'NIFTY50', noTick);
    const d = r.details;
    // r1 = (1000 − 1010)/1010, r2 = 0.1, r3 = (1210 − 1100)/1100 = 0.1
    expect(d.netReturn).toBeCloseTo((1 + -10 / 1010) * 1.1 * 1.1 - 1, 6);
    expect(d.grossReturn).toBeCloseTo(0.21, 6);
    expect(d.feeDrag).toBeCloseTo(0.21 - d.netReturn, 6);
    expect(d.totalFees).toBe(10);
    expect(d.averagePortfolioValue).toBeCloseTo(700, 6);
    expect(d.turnoverPeriod).toBeCloseTo(1105 / 700, 4);
    expect(d.buyHoldReturn).toBeCloseTo(1210 / 1010 - 1, 6);
    expect(d.niftyReturn).toBeCloseTo(0.1, 6);
    expect(d.equity.map((p) => p.value)).toEqual([1000, 1100, 0]);
    expect(r.status).toBe('insufficient'); // only 2 trades over 2 days
    expect(r.headline).toBe('Insufficient data');
  });

  it('values symbols without price data at the last trade price and flags them', () => {
    const trades = [t('2024-01-01', 'Y', 'BUY', 1, 50), t('2024-01-03', 'Y', 'BUY', 1, 60)];
    const r = computeOverconfidence(trades, book(N), 'NIFTY50', noTick);
    expect(r.details.markedAtTradePrice).toEqual(['Y']);
    expect(r.details.equity.at(-1)?.value).toBe(120);
  });

  it('handles an empty trade list and a missing index', () => {
    expect(computeOverconfidence([], book(), 'NIFTY50', noTick).status).toBe('insufficient');
    const r = computeOverconfidence([t('2024-01-01', 'X', 'BUY', 1, 100)], book(X), 'NIFTY50', noTick);
    expect(r.details.niftyReturn).toBeNull();
  });

  it('scores heavy trading high and buy-and-hold low', () => {
    const cal = weekdayCalendar('2023-01-02', 300);
    const prices = book(
      series(
        'X',
        cal,
        cal.map((_, i) => 100 + i * 0.1),
      ),
      flat('NIFTY50', cal, 1000),
    );
    const churn = [];
    for (let i = 0; i + 1 < cal.length; i += 2) {
      churn.push(t(cal[i] as string, 'X', 'BUY', 100, 100 + i * 0.1, 20));
      churn.push(t(cal[i + 1] as string, 'X', 'SELL', 100, 100 + (i + 1) * 0.1, 20));
    }
    const hi = computeOverconfidence(churn, prices, 'NIFTY50', noTick);
    expect(hi.status).toBe('ok');
    expect(hi.details.turnoverAnnual).toBeGreaterThan(50);
    expect(hi.score).toBeGreaterThanOrEqual(60);
    expect(hi.confidence).toBe('high');
    expect(hi.explanation).toMatch(/overconfidence/);
    expect(hi.drivers.length).toBeGreaterThan(0);

    const hold = [0, 1, 2, 3, 4].map((k) => t(cal[k] as string, 'X', 'BUY', 10, 100 + k * 0.1, 1));
    hold.push(t(cal[299] as string, 'X', 'SELL', 1, 129.9, 1));
    const lo = computeOverconfidence(hold, prices, 'NIFTY50', noTick);
    expect(lo.status).toBe('ok');
    expect(lo.score).toBeLessThan(20);
    expect(lo.confidence).toBe('low');
    expect(lo.details.shortfallAnnual).not.toBeNull();
  });
});
