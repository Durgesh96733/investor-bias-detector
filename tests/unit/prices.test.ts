import { describe, expect, it } from 'vitest';
import { PriceBook, detectSeriesSplits, manifestSchema, parsePricesCsv, priceFileSchema, priceFileToSeries } from '../../src/core/prices';
import { findForbiddenKey, safeParseJson } from '../../src/core/safeJson';
import { series } from './helpers';

const s = series('TCS', ['2024-01-01', '2024-01-02', '2024-01-05'], [100, 101, 103]);

describe('PriceBook look-ups', () => {
  const b = new PriceBook([s]);
  it('returns the close on the date or the last one before it (holidays)', () => {
    expect(b.asOf('TCS', '2024-01-02')).toEqual({ date: '2024-01-02', close: 101 });
    expect(b.asOf('TCS', '2024-01-04')).toEqual({ date: '2024-01-02', close: 101 });
    expect(b.asOf('TCS', '2030-01-01')).toEqual({ date: '2024-01-05', close: 103 });
  });
  it('never returns a later bar', () => {
    expect(b.asOf('TCS', '2023-12-31')).toBeNull();
    expect(b.asOf('NOPE', '2024-01-02')).toBeNull();
    expect(b.indexAsOf('NOPE', '2024-01-02')).toBe(-1);
  });
  it('reports coverage and range', () => {
    expect(b.covers('TCS', '2024-01-03')).toBe(true);
    expect(b.covers('TCS', '2024-01-06')).toBe(false);
    expect(b.covers('NOPE', '2024-01-03')).toBe(false);
    expect(b.range('TCS')).toEqual({ start: '2024-01-01', end: '2024-01-05' });
    expect(b.range('NOPE')).toBeNull();
    expect(b.symbols()).toEqual(['TCS']);
  });
  it('adds uploaded series without replacing bundled ones', () => {
    const extra = series('ABC', ['2024-01-01'], [5]);
    const { book, skipped } = b.withExtra([extra, series('TCS', ['2024-01-01'], [1])]);
    expect(book.has('ABC')).toBe(true);
    expect(book.asOf('TCS', '2024-01-05')?.close).toBe(103);
    expect(skipped).toEqual(['TCS']);
  });
});

describe('price JSON (safe import)', () => {
  const good = { symbol: 'TCS', dates: ['2024-01-01', '2024-01-02'], close: [1, 2], volume: [0, 5] };
  it('accepts a valid file', () => {
    const r = safeParseJson(JSON.stringify(good), priceFileSchema);
    expect(r.ok).toBe(true);
    if (r.ok) expect(priceFileToSeries(r.value).close).toEqual([1, 2]);
  });
  it.each([
    ['{"__proto__":{"polluted":1}}', /forbidden key: __proto__/],
    ['{"a":[{"constructor":{}}]}', /forbidden key: constructor/],
    ['{"a":{"b":{"prototype":1}}}', /forbidden key: prototype/],
    ['not json', /not valid JSON/],
    [JSON.stringify({ ...good, close: [1, -2] }), /expected format at close.1/],
    [JSON.stringify({ ...good, close: [1] }), /same length/],
    [JSON.stringify({ ...good, dates: ['2024-01-02', '2024-01-01'] }), /strictly increasing/],
    [JSON.stringify({ ...good, extra: 1 }), /expected format/],
  ])('rejects %s', (text, msg) => {
    const r = safeParseJson(text, priceFileSchema);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(msg);
  });
  it('does not pollute Object.prototype', () => {
    safeParseJson('{"__proto__":{"polluted":true}}', priceFileSchema);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('caps size and nesting depth', () => {
    expect(safeParseJson('{}', priceFileSchema, 1).ok).toBe(false);
    let deep: unknown = 1;
    for (let i = 0; i < 70; i++) deep = [deep];
    expect(findForbiddenKey(deep)).toBe('(nesting too deep)');
  });
  it('validates the manifest', () => {
    const m = {
      version: 1,
      source: 'yfinance',
      index: 'NIFTY50',
      symbols: ['TCS'],
      start: '2015-01-01',
      end: '2024-01-01',
      lastUpdated: '2024-01-01T00:00:00Z',
    };
    expect(manifestSchema.safeParse(m).success).toBe(true);
    expect(manifestSchema.safeParse({ ...m, version: 2 }).success).toBe(false);
  });
});

describe('parsePricesCsv', () => {
  it('parses, sorts and groups by symbol', () => {
    const r = parsePricesCsv('date,symbol,close,volume\n2024-01-02,abc.ns,11,100\n2024-01-01,ABC,10,\n2024-01-01,XYZ,5,1');
    expect(r.ok).toBe(true);
    expect(r.series).toEqual([
      { symbol: 'ABC', dates: ['2024-01-01', '2024-01-02'], close: [10, 11], volume: [0, 100] },
      { symbol: 'XYZ', dates: ['2024-01-01'], close: [5], volume: [1] },
    ]);
  });
  it('rejects bad rows naming row and column', () => {
    const r = parsePricesCsv(
      'date,symbol,close,volume\n2024-01-01,ABC,0,1\n2024-01-02,ABC,abc,1\n2024-02-30,ABC,1,1\n2024-01-03,ABC,1,-1\n2024-01-04,ABC,2,1\n2024-01-04,ABC,3,1',
    );
    expect(r.issues.map((i) => [i.row, i.column])).toEqual([
      [2, 'close'],
      [3, 'close'],
      [4, 'date'],
      [5, 'volume'],
      [7, 'date'],
    ]);
    expect(r.series[0]?.dates).toEqual(['2024-01-04']);
  });
  it('handles missing columns, header-only and syntax errors', () => {
    expect(parsePricesCsv('date,symbol\n1,2').issues[0]?.message).toMatch(/missing column/);
    expect(parsePricesCsv('date,symbol,close').issues[0]?.message).toMatch(/no data rows/);
    expect(parsePricesCsv('date,symbol,close\n"x').ok).toBe(false);
    expect(parsePricesCsv('date;symbol;close\n2024-01-01;ABC;1,5').series[0]?.close).toEqual([1.5]);
  });
});

describe('split detection', () => {
  it('flags overnight ratio jumps beyond circuit limits', () => {
    const x = series('X', ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04'], [1000, 1010, 505, 2000]);
    expect(detectSeriesSplits(x)).toEqual([
      { symbol: 'X', date: '2024-01-03', ratio: 0.5 },
      { symbol: 'X', date: '2024-01-04', ratio: 2000 / 505 },
    ]);
    expect(detectSeriesSplits(s)).toEqual([]);
  });
});
