import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/analyze';
import { parsePricesCsv, PriceBook } from '../../src/core/prices';
import { PROFILES, generateInvestor, mulberry32, syntheticUniverse, tradesToCsv, weekdayCalendar } from '../../src/core/sampleGen';
import { parseTradesCsv, prepareTrades } from '../../src/core/trades';
import { TODAY } from './helpers';

describe('seeded generators', () => {
  it('mulberry32 is deterministic and in [0, 1)', () => {
    const a = mulberry32(1);
    const b = mulberry32(1);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
  });

  it('weekday calendar skips weekends', () => {
    expect(weekdayCalendar('2024-01-05', 3)).toEqual(['2024-01-05', '2024-01-08', '2024-01-09']);
  });

  it('generateInvestor needs price data', () => {
    expect(() => generateInvestor('disciplined', new PriceBook([]), ['NOPE'], 1)).toThrow(/no price data/);
  });
});

describe.each([7, 13])('sample investors (universe seed %i)', (seed) => {
  const u = syntheticUniverse(30, 1300, seed);
  const book = new PriceBook(u.series);
  const run = (profile: (typeof PROFILES)[number]) => {
    const raw = generateInvestor(profile, book, u.symbols, seed + 1);
    // round-trip through CSV to exercise the real input path
    const parsed = parseTradesCsv(tradesToCsv(raw), { today: TODAY });
    expect(parsed.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const prepared = prepareTrades(parsed.trades, { dropDuplicates: false });
    expect(prepared.issues).toEqual([]);
    return { raw, result: analyze({ trades: prepared.trades, prices: book, method: 'average' }) };
  };
  const disciplined = run('disciplined').result.biases;
  const disposition = run('disposition').result.biases;
  const overtrader = run('overtrader').result.biases;

  it('is deterministic for a given seed', () => {
    expect(generateInvestor('overtrader', book, u.symbols, 3)).toEqual(generateInvestor('overtrader', book, u.symbols, 3));
  });

  it('disciplined investor scores low on every bias', () => {
    for (const b of Object.values(disciplined)) {
      if (b.status === 'ok') expect(b.score, b.id).toBeLessThanOrEqual(30);
    }
    expect(disciplined.disposition.status).toBe('ok');
    expect(disciplined.overconfidence.status).toBe('ok');
  });

  it('disposition-heavy investor shows a strong, significant disposition effect', () => {
    expect(disposition.disposition.status).toBe('ok');
    expect(disposition.disposition.score).toBeGreaterThanOrEqual(70);
    expect(disposition.disposition.details.test?.p).toBeLessThan(0.01);
    expect(disposition.disposition.score).toBeGreaterThan((disciplined.disposition.score ?? 0) + 40);
    expect(disposition.anchoring.details.breakEvenScore).toBeGreaterThanOrEqual(50);
    expect(disposition.holding.details.ratio).toBeGreaterThan(1);
  });

  it('overtrader shows overtrading, attention buying and round-number anchoring', () => {
    expect(overtrader.overconfidence.score).toBeGreaterThanOrEqual(60);
    expect(overtrader.overconfidence.score).toBeGreaterThan((disciplined.overconfidence.score ?? 0) + 30);
    expect(overtrader.attention.score).toBeGreaterThanOrEqual(70);
    expect(overtrader.attention.details.oneSidedP).toBeLessThan(0.001);
    expect(overtrader.anchoring.details.roundScore).toBeGreaterThanOrEqual(70);
  });
});

describe('synthetic prices round-trip through the prices CSV parser', () => {
  it('parses back to the same series', () => {
    const u = syntheticUniverse(2, 50, 3);
    const s = u.series[0];
    if (!s) throw new Error('no series');
    const csv = ['date,symbol,close,volume', ...s.dates.map((d, i) => `${d},${s.symbol},${s.close[i]},${s.volume[i]}`)].join('\n');
    expect(parsePricesCsv(csv).series[0]).toEqual(s);
  });
});
