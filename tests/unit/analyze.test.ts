import { describe, expect, it } from 'vitest';
import { MAX_ANALYSIS_TRADES, analyze, dataQualityWarnings, metricsCsv } from '../../src/core/analyze';
import { makeTicker } from '../../src/core/result';
import { BudgetExceededError, CancelledError, type Trade } from '../../src/core/types';
import { book, flat, series, t, weekdayCalendar } from './helpers';

const cal = weekdayCalendar('2024-01-01', 60);
const d = (i: number) => cal[i] as string;

describe('dataQualityWarnings', () => {
  it('flags missing symbols, out-of-range dates, missing index, splits and unadjusted prices', () => {
    const splitClose = cal.map((_, i) => (i < 20 ? 1000 : 500));
    const b = book(series('SPLIT', cal, splitClose), flat('SHORT', cal.slice(0, 10), 100));
    const trades: Trade[] = [
      t(d(1), 'SPLIT', 'BUY', 10, 1000),
      t(d(25), 'SPLIT', 'SELL', 10, 1000), // unadjusted: close is 500
      t(d(1), 'SHORT', 'BUY', 1, 100),
      t(d(30), 'SHORT', 'SELL', 1, 100), // after SHORT's data ends
      t(d(2), 'MISSING', 'BUY', 1, 10),
    ];
    const codes = dataQualityWarnings(trades, b, 'NIFTY50').map((w) => w.code);
    expect(codes).toEqual(['no-price-data', 'outside-price-range', 'no-index', 'split-in-prices', 'unadjusted-trade-prices']);
    const msgs = dataQualityWarnings(trades, b, 'NIFTY50')
      .map((w) => w.message)
      .join(' ');
    expect(msgs).toMatch(/MISSING/);
    expect(msgs).toMatch(/excluded from paper gain\/loss/);
    expect(msgs).toMatch(/SPLIT/);
  });

  it('is quiet for clean data and abbreviates long symbol lists', () => {
    const b = book(flat('A', cal, 100), flat('NIFTY50', cal, 1000));
    expect(dataQualityWarnings([t(d(1), 'A', 'BUY', 1, 100)], b, 'NIFTY50')).toEqual([]);
    const many = Array.from({ length: 15 }, (_, k) => t(d(1), `M${k}`, 'BUY', 1, 1));
    expect(dataQualityWarnings(many, b, 'NIFTY50')[0]?.message).toMatch(/and 3 more/);
  });
});

describe('analyze', () => {
  const b = book(flat('A', cal, 100), flat('NIFTY50', cal, 1000));
  const trades = [t(d(0), 'A', 'BUY', 10, 100, 1), t(d(5), 'A', 'SELL', 5, 100, 1)];

  it('returns all five biases, a summary and progress updates', () => {
    const stages: string[] = [];
    const r = analyze({ trades, prices: b, method: 'average' }, { onProgress: (p) => stages.push(p.stage) });
    expect(Object.keys(r.biases)).toEqual(['disposition', 'overconfidence', 'attention', 'anchoring', 'holding']);
    expect(r.summary).toEqual({ trades: 2, symbols: 1, start: d(0), end: d(5) });
    expect(stages[0]).toBe('Building ledger');
    expect(stages.at(-1)).toBe('Done');
    for (const bias of Object.values(r.biases)) {
      expect(bias.formula.length).toBeGreaterThan(0);
      expect(bias.scoreMapping.length).toBeGreaterThan(0);
      expect(bias.explanation.length).toBeGreaterThan(0);
    }
  });

  it('supports cancellation and a hard time budget', () => {
    expect(() => analyze({ trades, prices: b, method: 'fifo' }, { isCancelled: () => true })).toThrow(CancelledError);
    let now = 0;
    expect(() => analyze({ trades, prices: b, method: 'fifo' }, { deadline: 10, now: () => (now += 100) })).toThrow(BudgetExceededError);
    const tick = makeTicker(undefined);
    expect(() => tick('x', 0)).not.toThrow();
  });

  it('refuses more trades than the budget allows', () => {
    const many = new Array<Trade>(MAX_ANALYSIS_TRADES + 1).fill(trades[0] as Trade);
    expect(() => analyze({ trades: many, prices: b, method: 'average' })).toThrow(/Too many trades/);
  });

  it('exports metrics CSV with formula-injection protection', () => {
    const csv = metricsCsv(analyze({ trades, prices: b, method: 'fifo' }));
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('bias,metric,value');
    expect(lines).toContain('summary,cost_method,fifo');
    expect(lines.some((l) => l.startsWith('disposition,status,insufficient'))).toBe(true);
    for (const l of lines) {
      for (const cell of l.split(',')) expect(cell).not.toMatch(/^[=+\-@]/);
    }
  });

  it('includes z/p values and round-number rows when available', () => {
    const cal2 = weekdayCalendar('2024-01-01', 30);
    const tr: Trade[] = [
      t(cal2[0] as string, 'W', 'BUY', 10, 100),
      t(cal2[0] as string, 'L', 'BUY', 10, 100),
      t(cal2[0] as string, 'G', 'BUY', 100, 100),
    ];
    for (let k = 1; k <= 10; k++) tr.push(t(cal2[k] as string, 'G', 'SELL', 1, 110));
    const bb = book(flat('W', cal2, 150), flat('L', cal2, 50), flat('G', cal2, 110));
    const csv = metricsCsv(analyze({ trades: tr, prices: bb, method: 'average' }));
    expect(csv).toMatch(/disposition,p_value,0\.006/);
    expect(csv).toMatch(/anchoring,round_10_expected/);
  });
});
