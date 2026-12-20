import { describe, expect, it } from 'vitest';
import { addCalendarDays, daysBetween, isIsoDate, isWeekendIso, todayLocal } from '../../src/core/dates';
import { isValidSymbol, normalizeSymbol, priceFileName } from '../../src/core/symbols';
import { compareTrades, findDuplicates, parseTradesCsv, prepareTrades } from '../../src/core/trades';
import { TODAY, t } from './helpers';

const H = 'date,symbol,side,quantity,price,fees';
const parse = (body: string, header = H) => parseTradesCsv(`${header}\n${body}`, { today: TODAY });
const errors = (r: ReturnType<typeof parse>) => r.issues.filter((i) => i.severity === 'error');

describe('dates', () => {
  it('accepts real ISO dates only', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    for (const s of ['2023-02-29', '2023-02-31', '2024-13-01', '2024-1-01', '01/02/2024', '2024/01/02', '20240102', '2024-01-0x', '']) {
      expect(isIsoDate(s)).toBe(false);
    }
  });
  it('does calendar arithmetic on local date strings', () => {
    expect(daysBetween('2024-03-09', '2024-03-11')).toBe(2);
    expect(daysBetween('2023-12-31', '2024-12-31')).toBe(366);
    expect(addCalendarDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(isWeekendIso('2024-01-06')).toBe(true);
    expect(isWeekendIso('2024-01-08')).toBe(false);
    expect(todayLocal(new Date(2025, 0, 5, 23, 59))).toBe('2025-01-05');
  });
});

describe('symbols', () => {
  it('normalizes case, whitespace and exchange suffixes', () => {
    expect(normalizeSymbol('  reliance.ns ')).toBe('RELIANCE');
    expect(normalizeSymbol('tcs.BO')).toBe('TCS');
    expect(normalizeSymbol('m&m')).toBe('M&M');
    expect(isValidSymbol('BAJAJ-AUTO')).toBe(true);
    expect(isValidSymbol('BAD SYMBOL')).toBe(false);
    expect(isValidSymbol('')).toBe(false);
    expect(isValidSymbol('A'.repeat(21))).toBe(false);
    expect(normalizeSymbol('x'.repeat(50))).toHaveLength(50);
    expect(priceFileName('M&M')).toBe('M_M.json');
    expect(priceFileName('BAJAJ-AUTO')).toBe('BAJAJ-AUTO.json');
  });
});

describe('parseTradesCsv — file level', () => {
  it('parses a valid file with optional fees and normalized symbols', () => {
    const r = parse('2024-01-02,infy.ns,buy,10,1500.5,\n2024-01-03,INFY,SELL,5,1510,12.5');
    expect(r.ok).toBe(true);
    expect(r.issues).toEqual([]);
    expect(r.trades).toEqual([
      { row: 2, date: '2024-01-02', symbol: 'INFY', side: 'BUY', quantity: 10, price: 1500.5, fees: 0, id: null },
      { row: 3, date: '2024-01-03', symbol: 'INFY', side: 'SELL', quantity: 5, price: 1510, fees: 12.5, id: null },
    ]);
  });

  it('rejects an empty file and a header-only file', () => {
    expect(parseTradesCsv('', { today: TODAY }).issues[0]?.message).toMatch(/empty/);
    const r = parseTradesCsv(H, { today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.message).toMatch(/no data rows/);
  });

  it('names missing columns and rejects duplicate or empty header names', () => {
    const r = parse('2024-01-02,TCS,BUY,1', 'date,symbol,side,quantity');
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.message).toMatch(/Missing required column: price/);
    expect(parse('x', 'date,date,symbol,side,quantity,price').issues[0]?.message).toMatch(/"date" twice/);
    expect(parse('x', 'date,,symbol,side,quantity,price').issues[0]?.message).toMatch(/empty column name/);
  });

  it('warns about extra columns but keeps going', () => {
    const r = parse('2024-01-02,TCS,BUY,1,3000,0,hello', `${H},note`);
    expect(r.ok).toBe(true);
    expect(r.issues).toEqual([expect.objectContaining({ severity: 'warning', code: 'extra-columns' })]);
  });

  it('handles BOM, CRLF, ; delimiter with decimal commas, and quoted commas', () => {
    const semi = parseTradesCsv('\uFEFFdate;symbol;side;quantity;price;fees\r\n2024-01-02;TCS;BUY;2;3000,50;1,25\r\n', { today: TODAY });
    expect(semi.trades[0]).toMatchObject({ price: 3000.5, fees: 1.25 });
    const quoted = parse('2024-01-02,"TCS",BUY,"2","3000.5",0');
    expect(quoted.trades[0]).toMatchObject({ symbol: 'TCS', quantity: 2 });
    const tooMany = parse('2024-01-02,TCS,BUY,2,3,000,0');
    expect(errors(tooMany)[0]?.message).toMatch(/Row 2: has 7 values but the header has 6/);
  });

  it('treats missing trailing cells as blank', () => {
    const r = parse('2024-01-02,TCS,BUY,2');
    expect(errors(r)[0]).toMatchObject({ row: 2, column: 'price' });
    expect(errors(r)[0]?.message).toMatch(/is required/);
  });

  it('surfaces a CSV syntax error with its row', () => {
    const r = parse('2024-01-02,"TCS,BUY,1,1,0');
    expect(r.ok).toBe(false);
    expect(r.issues[0]).toMatchObject({ row: 2 });
  });
});

describe('parseTradesCsv — values', () => {
  const cases: [string, string, RegExp][] = [
    ['2024-01-02,TCS,BUY,-5,100,0', 'quantity', /greater than 0/],
    ['2024-01-02,TCS,BUY,0,100,0', 'quantity', /greater than 0/],
    ['2024-01-02,TCS,BUY,1.5,100,0', 'quantity', /whole number/],
    ['2024-01-02,TCS,BUY,NaN,100,0', 'quantity', /plain number/],
    ['2024-01-02,TCS,BUY,10,Infinity,0', 'price', /plain number/],
    ['2024-01-02,TCS,BUY,10,1e3,0', 'price', /plain number/],
    ['2024-01-02,TCS,BUY,10,0,0', 'price', /greater than 0/],
    ['2024-01-02,TCS,BUY,10,-1,0', 'price', /greater than 0/],
    ['2024-01-02,TCS,BUY,99999999999,1,0', 'quantity', /unrealistically large/],
    ['2024-01-02,TCS,BUY,1,99999999,0', 'price', /unrealistically large/],
    ['2024-01-02,TCS,BUY,10,100,-1', 'fees', /0 or more/],
    ['2024-01-02,TCS,BUY,10,100,abc', 'fees', /plain number/],
    ['2023-02-31,TCS,BUY,10,100,0', 'date', /real calendar date/],
    ['02/01/2024,TCS,BUY,10,100,0', 'date', /YYYY-MM-DD/],
    [',TCS,BUY,10,100,0', 'date', /is required/],
    ['2024-01-02,,BUY,10,100,0', 'symbol', /is required/],
    ['2024-01-02,TC S,BUY,10,100,0', 'symbol', /NSE symbol/],
    ['2024-01-02,TCS,HOLD,10,100,0', 'side', /BUY or SELL/],
    ['2024-01-02,TCS,,10,100,0', 'side', /BUY or SELL/],
    ['2030-01-02,TCS,BUY,10,100,0', 'date', /in the future/],
    ['1985-01-02,TCS,BUY,10,100,0', 'date', /before 1990/],
    ['2024-01-02,TCS,BUY,1,10,11', 'fees', /larger than the trade value/],
  ];
  it.each(cases)('%s → error in %s', (line, column, msg) => {
    const r = parse(line);
    const e = errors(r);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ row: 2, column });
    expect(e[0]?.message).toMatch(msg);
    expect(e[0]?.message).toMatch(/^Row 2/);
    expect(r.trades).toHaveLength(0);
  });

  it('accepts mixed valid rows and rejects only the bad ones', () => {
    const r = parse('2024-01-02,TCS,BUY,10,100,0\n2024-02-30,TCS,BUY,1,1,0\n2024-01-03,TCS,SELL,5,110,0');
    expect(r.trades.map((x) => x.row)).toEqual([2, 4]);
    expect(errors(r).map((e) => e.row)).toEqual([3]);
  });

  it('never throws on hostile input', () => {
    const nasty = ['<script>alert(1)</script>', '=cmd|calc', '\u0000', '😀'.repeat(20), '"'.repeat(5)].join(',');
    expect(() => parse(nasty)).not.toThrow();
  });
});

describe('duplicates', () => {
  it('reports exact duplicate rows and duplicate ids', () => {
    const r = parse('2024-01-02,TCS,BUY,10,100,0,a\n2024-01-02,TCS,BUY,10,100,0,b\n2024-01-03,TCS,BUY,1,100,0,a', `${H},id`);
    expect(r.duplicateGroups).toEqual([[2, 3]]);
    expect(r.issues.map((i) => i.code).sort()).toEqual(['duplicate-id', 'duplicate-rows']);
    expect(r.trades[0]?.id).toBe('a');
  });

  it('can keep or drop duplicates', () => {
    const a = t('2024-01-02', 'TCS', 'BUY', 10, 100);
    const b = { ...a, row: a.row + 100 };
    expect(findDuplicates([a, b])).toHaveLength(1);
    expect(prepareTrades([a, b], { dropDuplicates: false }).trades).toHaveLength(2);
    expect(prepareTrades([a, b], { dropDuplicates: true }).trades).toEqual([a]);
  });
});

describe('prepareTrades — no short selling', () => {
  it('rejects SELL before any BUY and selling more than held, with row numbers', () => {
    const rows = [
      t('2024-01-01', 'TCS', 'SELL', 1, 100),
      t('2024-01-02', 'TCS', 'BUY', 5, 100),
      t('2024-01-03', 'TCS', 'SELL', 6, 100),
      t('2024-01-04', 'TCS', 'SELL', 5, 100),
      t('2024-01-05', 'TCS', 'SELL', 1, 100),
    ];
    const r = prepareTrades(rows, { dropDuplicates: false });
    expect(r.trades.map((x) => x.date)).toEqual(['2024-01-02', '2024-01-04']);
    expect(r.issues.map((i) => i.code)).toEqual(['sell-before-buy', 'oversell', 'oversell']);
    expect(r.issues[0]?.message).toMatch(new RegExp(`Row ${rows[0]?.row}: SELL of TCS`));
    expect(r.issues[1]?.message).toMatch(/only 5 are held/);
  });

  it('sorts by date and runs same-day buys before sells', () => {
    const s = t('2024-01-02', 'TCS', 'SELL', 5, 100);
    const b = t('2024-01-02', 'TCS', 'BUY', 5, 100);
    const r = prepareTrades([s, b], { dropDuplicates: false });
    expect(r.issues).toEqual([]);
    expect(r.trades).toEqual([b, s]);
    expect(compareTrades(b, b)).toBe(0);
  });
});
