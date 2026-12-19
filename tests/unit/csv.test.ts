import { describe, expect, it } from 'vitest';
import {
  decodeCsvBytes,
  detectDelimiter,
  escapeFormula,
  hasCsvExtension,
  looksBinary,
  parseCsv,
  parseDecimal,
  toCsv,
} from '../../src/core/csv';

const enc = (s: string) => new TextEncoder().encode(s);

describe('parseCsv', () => {
  it('parses a simple file and lower-cases the header', () => {
    const r = parseCsv('Date,Symbol\n2024-01-01,TCS\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.table.header).toEqual(['date', 'symbol']);
    expect(r.table.records).toEqual([{ row: 2, cells: ['2024-01-01', 'TCS'] }]);
  });

  it('strips a UTF-8 BOM', () => {
    const r = parseCsv('\uFEFFdate,symbol\n2024-01-01,TCS');
    expect(r.ok && r.table.header[0]).toBe('date');
  });

  it('handles CRLF and lone CR line endings', () => {
    const r = parseCsv('a,b\r\n1,2\r\n3,4\r5,6');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.table.records.map((x) => x.cells)).toEqual([
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ]);
    expect(r.table.records.map((x) => x.row)).toEqual([2, 3, 4]);
  });

  it('detects ; and tab delimiters', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('a,b;c')).toBe(',');
    const r = parseCsv('a;b\n1,5;2');
    expect(r.ok && r.table.records[0]?.cells).toEqual(['1,5', '2']);
  });

  it('handles quoted commas, escaped quotes and embedded newlines', () => {
    const r = parseCsv('a,b,c\n"x, y","say ""hi""","line1\nline2"\nnext,2,3');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.table.records[0]?.cells).toEqual(['x, y', 'say "hi"', 'line1\nline2']);
    expect(r.table.records[1]?.row).toBe(4);
  });

  it('keeps unicode text intact', () => {
    const r = parseCsv('a,b\n₹ रुपया,🙂');
    expect(r.ok && r.table.records[0]?.cells).toEqual(['₹ रुपया', '🙂']);
  });

  it('skips blank lines and trims unquoted cells', () => {
    const r = parseCsv('a,b\n\n  1 , 2 \n\n');
    expect(r.ok && r.table.records).toEqual([{ row: 3, cells: ['1', '2'] }]);
  });

  it('reports an empty file', () => {
    const r = parseCsv('');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/empty/);
  });

  it('rejects unterminated quotes, stray quotes and text after a closing quote', () => {
    const a = parseCsv('a,b\n"open,1');
    expect(!a.ok && a.message).toMatch(/Row 2: a quoted value is never closed/);
    const b = parseCsv('a,b\nab"c,1');
    expect(!b.ok && b.message).toMatch(/stray quote/);
    const c = parseCsv('a,b\n"x"y,1');
    expect(!c.ok && c.message).toMatch(/after a closing quote/);
  });

  it('enforces size, row and field-length limits', () => {
    expect(parseCsv('a\n1', { maxChars: 2 }).ok).toBe(false);
    const rows = 'a\n' + '1\n'.repeat(6);
    const r = parseCsv(rows, { maxRows: 5 });
    expect(!r.ok && r.message).toMatch(/more than 5 data rows/);
    const long = parseCsv(`a\n${'x'.repeat(300)}`);
    expect(!long.ok && long.message).toMatch(/longer than 256/);
    const longQ = parseCsv(`a\n"${'x'.repeat(300)}"`);
    expect(longQ.ok).toBe(false);
  });
});

describe('parseDecimal', () => {
  it.each([
    ['100', 100],
    ['  12.50 ', 12.5],
    ['-3', -3],
    ['+4.5', 4.5],
    ['.5', 0.5],
  ])('accepts %s', (s, v) => expect(parseDecimal(s)).toBe(v));

  it.each(['', 'NaN', 'Infinity', '-Infinity', '1e5', '1,000', '1.2.3', 'abc', '--1', '-', '.', '1'.repeat(31)])('rejects %s', (s) => {
    expect(parseDecimal(s)).toBeNull();
  });

  it('accepts a decimal comma only when allowed', () => {
    expect(parseDecimal('1,5')).toBeNull();
    expect(parseDecimal('1,5', true)).toBe(1.5);
  });
});

describe('binary sniffing and decoding', () => {
  it('flags zip/xlsx, pdf, images, NUL bytes and control-heavy data', () => {
    expect(looksBinary(new Uint8Array([0x50, 0x4b, 3, 4]))).toBe(true);
    expect(looksBinary(enc('%PDF-1.7'))).toBe(true);
    expect(looksBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    expect(looksBinary(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(true);
    expect(looksBinary(new Uint8Array([0xd0, 0xcf, 0x11]))).toBe(true);
    expect(looksBinary(enc('a,b\n1,\u0000'))).toBe(true);
    expect(looksBinary(new Uint8Array(100).fill(1))).toBe(true);
    expect(looksBinary(enc('date,symbol\n2024-01-01,TCS\r\n'))).toBe(false);
  });

  it('decodes valid UTF-8 and rejects bad input', () => {
    expect(decodeCsvBytes(enc('a,b'))).toEqual({ ok: true, text: 'a,b' });
    expect(decodeCsvBytes(new Uint8Array()).ok).toBe(false);
    expect(decodeCsvBytes(new Uint8Array([0x61, 0xc3, 0x28])).ok).toBe(false);
    expect(decodeCsvBytes(enc('abc'), 2).ok).toBe(false);
    const xl = decodeCsvBytes(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]));
    expect(!xl.ok && xl.message).toMatch(/renamed/);
  });

  it('checks the file extension', () => {
    expect(hasCsvExtension('trades.CSV')).toBe(true);
    expect(hasCsvExtension('t.txt')).toBe(true);
    expect(hasCsvExtension('t.xlsx')).toBe(false);
  });
});

describe('CSV export', () => {
  it('prefixes formula-like cells with a quote', () => {
    for (const s of ['=1+1', '+cmd', '-2', '@SUM(A1)', '\tx', '\rx']) expect(escapeFormula(s)).toBe(`'${s}`);
    expect(escapeFormula('safe')).toBe('safe');
    expect(escapeFormula('')).toBe('');
  });

  it('quotes cells with delimiters and guards every cell including headers', () => {
    const csv = toCsv(
      ['=h', 'b'],
      [
        ['=HYPERLINK("x")', 'a,b'],
        [-1.5, null],
        [Number.NaN, true],
      ],
    );
    expect(csv).toBe(`'=h,b\r\n"'=HYPERLINK(""x"")","a,b"\r\n'-1.5,\r\n,true\r\n`);
  });
});
