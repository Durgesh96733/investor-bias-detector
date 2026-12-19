import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_DATA_ROWS, parseCsv } from '../../src/core/csv';
import { checkCsvFileMeta } from '../../src/core/fileCheck';
import { MAX_PRICE_ROWS, parsePricesCsv } from '../../src/core/prices';
import { parseTradesCsv } from '../../src/core/trades';
import { workerRequestSchema, workerResponseSchema } from '../../src/workers/protocol';
import { TODAY } from './helpers';

const H = 'date,symbol,side,quantity,price,fees';
const parse = (body: string) => parseTradesCsv(`${H}\n${body}`, { today: TODAY });
const errs = (r: ReturnType<typeof parse>) => r.issues.filter((i) => i.severity === 'error');

describe('file metadata (zod, before reading)', () => {
  it.each([
    ['trades.csv', 10, true],
    ['TRADES.TXT', 10, true],
    ['trades.xlsx', 10, false],
    ['trades.csv.exe', 10, false],
    ['', 10, false],
    ['a.csv', 0, false],
    ['a.csv', 5 * 1024 * 1024 + 1, false],
    ['a.csv', 1.5, false],
    [`${'x'.repeat(300)}.csv`, 10, false],
  ] as const)('%s (%d bytes) → ok=%s', (name, size, ok) => {
    expect(checkCsvFileMeta(name, size).ok).toBe(ok);
  });
  it('names the problem', () => {
    const r = checkCsvFileMeta('big.csv', 6 * 1024 * 1024);
    expect(!r.ok && r.message).toMatch(/“big.csv” is larger than the 5 MB limit/);
  });
});

describe('values checklist extras', () => {
  it('rejects only the rows whose date format differs in a mixed-format file', () => {
    const r = parse(
      '2024-01-02,TCS,BUY,1,100,0\n03/01/2024,TCS,BUY,1,100,0\n2024-1-4,TCS,BUY,1,100,0\n4 Jan 2024,TCS,BUY,1,100,0\n2024-01-05,TCS,BUY,1,100,0',
    );
    expect(r.trades.map((t) => t.row)).toEqual([2, 6]);
    expect(errs(r).map((e) => [e.row, e.column])).toEqual([
      [3, 'date'],
      [4, 'date'],
      [5, 'date'],
    ]);
  });
  it('rejects huge numbers without precision surprises', () => {
    expect(errs(parse(`2024-01-02,TCS,BUY,${'9'.repeat(31)},100,0`))[0]?.message).toMatch(/plain number/);
    expect(errs(parse('2024-01-02,TCS,BUY,9007199254740993,100,0'))[0]?.message).toMatch(/unrealistically large/);
    expect(errs(parse('2024-01-02,TCS,BUY,1,100,99999999999999'))[0]?.message).toMatch(/unrealistically large|larger than the trade value/);
  });
  it('rejects unicode / homoglyph symbols but keeps unicode elsewhere harmless', () => {
    expect(errs(parse('2024-01-02,रिलायंस,BUY,1,100,0'))[0]).toMatchObject({ column: 'symbol' });
    expect(errs(parse('2024-01-02,ТСS,BUY,1,100,0'))[0]).toMatchObject({ column: 'symbol' }); // Cyrillic Т and С
    const r = parseTradesCsv(`${H},id\n2024-01-02,TCS,BUY,1,100,0,订单-₹-🙂`, { today: TODAY });
    expect(r.trades[0]?.id).toBe('订单-₹-🙂');
  });
  it('keeps markup in text fields as inert text', () => {
    const r = parseTradesCsv(`${H},id\n2024-01-02,TCS,BUY,1,100,0,<img src=x onerror=alert(1)>`, { today: TODAY });
    expect(r.trades[0]?.id).toBe('<img src=x onerror=alert(1)>');
    const bad = parse('2024-01-02,<script>,BUY,1,100,0');
    expect(errs(bad)[0]?.message).toContain('"<script>"');
  });
  it('treats blank cells per column', () => {
    const r = parse('2024-01-02,TCS,BUY,1,100,\n2024-01-02,TCS,BUY,,100,0');
    expect(r.trades[0]?.fees).toBe(0);
    expect(errs(r)[0]).toMatchObject({ row: 3, column: 'quantity' });
  });
});

describe('size budgets and ReDoS safety', () => {
  it('parses hostile 5 MB inputs quickly', () => {
    const inputs = [
      '"'.repeat(5_000_000),
      ','.repeat(5_000_000),
      `a\n${'"",'.repeat(1_600_000)}`,
      `${H}\n${'2024-01-02,TCS,BUY,1,100,0\n'.repeat(1000)}${' '.repeat(4_000_000)}`,
      '\n'.repeat(5_000_000),
    ];
    for (const s of inputs) {
      const t0 = performance.now();
      expect(() => parseCsv(s)).not.toThrow();
      expect(performance.now() - t0).toBeLessThan(3000);
    }
  });
  it('accepts exactly 50,000 data rows and rejects one more', () => {
    const row = '2024-01-02,TCS,BUY,1,100,0\n';
    expect(parseTradesCsv(`${H}\n${row.repeat(MAX_DATA_ROWS)}`, { today: TODAY }).trades).toHaveLength(MAX_DATA_ROWS);
    const over = parseTradesCsv(`${H}\n${row.repeat(MAX_DATA_ROWS + 1)}`, { today: TODAY });
    expect(over.ok).toBe(false);
    expect(over.issues[0]?.message).toMatch(/more than 50,000 data rows/);
  });
  it('allows long prices files up to their own cap', () => {
    const rows = Array.from({ length: 60_000 }, (_, i) => `2020-01-01,S${i},1,1`).join('\n');
    const r = parsePricesCsv(`date,symbol,close,volume\n${rows}`);
    expect(r.ok).toBe(true);
    expect(MAX_PRICE_ROWS).toBeGreaterThan(MAX_DATA_ROWS);
  });
});

describe('worker message schemas', () => {
  const base = { id: 1, tradesText: 'x', pricesText: null, today: '2024-01-02' };
  it('accepts valid requests and rejects malformed or oversized ones', () => {
    expect(workerRequestSchema.safeParse({ type: 'validate', ...base }).success).toBe(true);
    expect(
      workerRequestSchema.safeParse({ type: 'analyze', ...base, method: 'fifo', dropDuplicates: false, budgetMs: 30_000 }).success,
    ).toBe(true);
    expect(
      workerRequestSchema.safeParse({ type: 'analyze', ...base, method: 'lifo', dropDuplicates: false, budgetMs: 30_000 }).success,
    ).toBe(false);
    expect(
      workerRequestSchema.safeParse({ type: 'analyze', ...base, method: 'fifo', dropDuplicates: false, budgetMs: 10 ** 9 }).success,
    ).toBe(false);
    expect(workerRequestSchema.safeParse({ type: 'validate', ...base, tradesText: 'x'.repeat(5 * 1024 * 1024 + 1) }).success).toBe(false);
    expect(workerRequestSchema.safeParse({ type: 'validate', ...base, today: '2024-02-31' }).success).toBe(false);
    expect(workerRequestSchema.safeParse({ type: 'validate', ...base, extra: 1 }).success).toBe(false);
    expect(workerRequestSchema.safeParse({ type: 'evil', ...base }).success).toBe(false);
  });
  it('checks reply envelopes', () => {
    expect(workerResponseSchema.safeParse({ type: 'progress', id: 1, stage: 'x', fraction: 0.5 }).success).toBe(true);
    expect(workerResponseSchema.safeParse({ type: 'progress', id: 1, stage: 'x', fraction: 2 }).success).toBe(false);
    expect(workerResponseSchema.safeParse({ type: 'error', id: 1, kind: 'error', message: 'm' }).success).toBe(true);
    expect(workerResponseSchema.safeParse({ type: 'result', id: 1, result: {}, report: {} }).success).toBe(false);
  });
});

describe('source guard', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(f)) files.push(p);
    }
  };
  walk(join(__dirname, '../../src'));
  const banned: [string, RegExp][] = [
    ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
    ['innerHTML/outerHTML', /\.(inner|outer)HTML\b/],
    ['insertAdjacentHTML', /insertAdjacentHTML/],
    ['eval', /\beval\s*\(/],
    ['new Function', /new\s+Function\s*\(/],
    ['string timers', /set(Timeout|Interval)\s*\(\s*['"`]/],
    ['console', /\bconsole\.(log|debug|info)\s*\(/],
    ['leftover markers', /\b(TODO|FIXME|XXX|HACK)\b|placeholder data|stub/i],
    ['target=_blank without rel', /target="_blank"(?![^>]*rel="noopener noreferrer")/],
  ];
  it('found the source files', () => expect(files.length).toBeGreaterThan(20));
  it.each(banned)('src has no %s', (_name, re) => {
    const hits = files.filter((f) => re.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
