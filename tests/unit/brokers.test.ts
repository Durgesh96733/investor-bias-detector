import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkCsvFileMeta } from '../../src/core/fileCheck';
import { validateInput } from '../../src/core/pipeline';
import { parseTradesCsv } from '../../src/core/trades';
import { xlsxToCsv } from '../../src/core/xlsx';
import { TODAY } from './helpers';

const Z =
  'symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time,expiry_date';
const fill = (sym: string, date: string, side: string, qty: number, price: string, trade: string, order: string, segment = 'EQ') =>
  `${sym},INE000A01000,${date},NSE,${segment},EQ,${side},false,${qty}.000000,${price},${trade},${order},${date}T09:21:55,`;
const G = 'Stock name,Symbol,ISIN,Type,Quantity,Value,Exchange,Exchange Order Id,Execution date and time,Order status';
const order = (sym: string, type: string, qty: string, value: string, id: string, when: string, status = 'Executed') =>
  `Some Company Ltd,${sym},INE000A01000,${type},${qty},${value},NSE,${id},${when},${status}`;
const parse = (...lines: string[]) => parseTradesCsv(lines.join('\n'), { today: TODAY });
const errors = (r: ReturnType<typeof parse>) => r.issues.filter((i) => i.severity === 'error');
const codes = (r: ReturnType<typeof parse>) => r.issues.map((i) => i.code);

describe('Zerodha tradebook', () => {
  it('combines the fills of one order at the average price', () => {
    const r = parse(
      Z,
      fill('INFY', '2024-01-02', 'buy', 6, '1500.000000', '1', '1100000000000011'),
      fill('INFY', '2024-01-02', 'buy', 4, '1505.000000', '2', '1100000000000011'),
      fill('INFY', '2024-01-02', 'buy', 4, '1505.000000', '3', '1100000000000012'),
      fill('INFY', '2024-01-03', 'sell', 14, '1600.000000', '4', '1100000000000013'),
    );
    expect(r.broker).toBe('zerodha');
    expect(errors(r)).toEqual([]);
    expect(r.trades).toEqual([
      { row: 2, date: '2024-01-02', symbol: 'INFY', side: 'BUY', quantity: 10, price: 1502, fees: 0, id: '1100000000000011', fills: 2 },
      { row: 4, date: '2024-01-02', symbol: 'INFY', side: 'BUY', quantity: 4, price: 1505, fees: 0, id: '1100000000000012' },
      { row: 5, date: '2024-01-03', symbol: 'INFY', side: 'SELL', quantity: 14, price: 1600, fees: 0, id: '1100000000000013' },
    ]);
    expect(codes(r)).toEqual(['broker-no-fees']);
  });

  it('skips F&O rows and repeated fills, and says so', () => {
    const same = fill('TCS', '2024-01-02', 'buy', 1, '3500.05', '1', '11');
    const r = parse(Z, same, same, fill('NIFTY24JAN21000CE', '2024-01-02', 'sell', 50, '100', '2', '12', 'FO'));
    expect(r.trades).toHaveLength(1);
    expect(r).toMatchObject({ totalRows: 3, skippedRows: 2 });
    expect(codes(r)).toEqual(['not-equity', 'repeated-trade', 'broker-no-fees']);
    expect(parse(Z, fill('NIFTY24JAN21000CE', '2024-01-02', 'sell', 50, '100', '2', '12', 'FO'))).toMatchObject({
      ok: false,
      skippedRows: 1,
    });
  });

  it('keeps separate orders at the same price, without calling them duplicates', () => {
    const r = parse(Z, fill('TCS', '2024-01-02', 'buy', 1, '3500', '1', '11'), fill('TCS', '2024-01-02', 'buy', 1, '3500', '2', '12'));
    expect(r.trades).toHaveLength(2);
    expect(r.duplicateGroups).toEqual([]);
  });

  it('does not merge on ids a spreadsheet has rounded', () => {
    const r = parse(
      Z,
      fill('TCS', '2024-01-02', 'buy', 1, '3500', '1', '1.1E+15'),
      fill('TCS', '2024-01-02', 'buy', 2, '3600', '2', '1.1E+15'),
    );
    expect(r.trades.map((t) => [t.quantity, t.price, t.id])).toEqual([
      [1, 3500, null],
      [2, 3600, null],
    ]);
  });

  it('names the broker column in errors and never guesses a rewritten date', () => {
    const r = parse(Z, fill('TCS', '01/02/2024', 'buy', 1, '3500', '1', '11'), fill('TCS', '2024-01-02', 'buy', 1, 'abc', '2', '12'));
    expect(errors(r).map((e) => [e.row, e.message.split(':')[0]])).toEqual([
      [2, 'Row 2, column "trade_date"'],
      [3, 'Row 3, column "price"'],
    ]);
  });
});

describe('Groww order history', () => {
  it('works out the price from the order value and leaves out cancelled orders', () => {
    const r = parse(
      'Name,Test Investor',
      'Unique Client Code,000',
      '',
      G,
      order('INFY', 'BUY', '10', '15020', '1', '02-01-2024 10:15 AM'),
      order('TCS', 'BUY', '3', '11250.3', '2', '13/01/2024 11:00'),
      order('TCS', 'BUY', '3', '11000', '3', '15 Jan 2024', 'Cancelled'),
      order('INFY', 'SELL', '10', '"17000"', '4', '2024-02-05 14:30:00'),
      '',
      'This is a system generated statement',
    );
    expect(r.broker).toBe('groww');
    expect(errors(r)).toEqual([]);
    expect(r.trades.map((t) => [t.row, t.date, t.symbol, t.side, t.quantity, t.price])).toEqual([
      [5, '2024-01-02', 'INFY', 'BUY', 10, 1502],
      [6, '2024-01-13', 'TCS', 'BUY', 3, 3750.1],
      [8, '2024-02-05', 'INFY', 'SELL', 10, 1700],
    ]);
    expect(r).toMatchObject({ totalRows: 4, skippedRows: 1 });
    expect(r.issues.find((i) => i.code === 'not-executed')?.message).toContain('Cancelled');
  });

  it('rejects numeric dates when the file is not consistently day-first', () => {
    const r = parse(G, order('TCS', 'BUY', '1', '3500', '1', '01/02/2024'), order('TCS', 'BUY', '1', '3500', '2', '01/13/2024'));
    expect(r.trades).toEqual([]);
    expect(errors(r).map((e) => e.row)).toEqual([2, 3]);
  });

  it('rejects unreadable quantities, values and dates instead of guessing', () => {
    const r = parse(
      G,
      order('TCS', 'BUY', '0', '100', '1', '02-01-2024'),
      order('TCS', 'BUY', '1', '', '2', '02-01-2024'),
      order('TCS', 'BUY', '1', '9', '3', 'soon'),
    );
    expect(errors(r).map((e) => e.row)).toEqual([2, 3, 4]);
  });
});

describe('files that are not broker exports', () => {
  it('leaves the original format untouched', () => {
    const r = parse('date,symbol,side,quantity,price,fees', '2024-01-02,TCS,BUY,1,3500,2');
    expect(r).toMatchObject({ broker: null, skippedRows: 0, issues: [] });
    expect(r.trades[0]).toEqual({ row: 2, date: '2024-01-02', symbol: 'TCS', side: 'BUY', quantity: 1, price: 3500, fees: 2, id: null });
  });
  it('points to the broker files when the columns are unknown', () => {
    expect(parse('a,b', '1,2').issues[0]?.message).toMatch(/Zerodha tradebook or Groww/);
  });
});

describe('Excel files written by a real spreadsheet library', () => {
  const load = async (name: string) => {
    const r = await xlsxToCsv(new Uint8Array(readFileSync(join(__dirname, '../fixtures', name))));
    if (!r.ok) throw new Error(r.message);
    return r.csv;
  };
  it('reads a Zerodha tradebook with client details above the table and Excel dates', async () => {
    const v = await validateInput({ tradesText: await load('zerodha-tradebook.xlsx'), pricesText: null, today: TODAY }, async () => null);
    expect(v.prepared.map((t) => [t.row, t.date, t.symbol, t.side, t.quantity, t.price])).toEqual([
      [10, '2024-01-02', 'INFY', 'BUY', 10, 1502],
      [12, '2024-01-03', 'M&M', 'BUY', 5, 1650.35],
      [14, '2024-02-05', 'INFY', 'SELL', 10, 1700],
    ]);
    expect(v.report).toMatchObject({ broker: 'zerodha', totalRows: 5, acceptedRows: 4, skippedRows: 1, canRun: true });
  });
  it('reads a Groww order history', async () => {
    const r = parse(await load('groww-order-history.xlsx'));
    expect(r.trades.map((t) => [t.row, t.date, t.symbol, t.price])).toEqual([
      [7, '2024-01-02', 'INFY', 1502],
      [8, '2024-01-13', 'TCS', 3750.1],
      [10, '2024-02-05', 'INFY', 1700],
    ]);
  });
  it('explains sales of shares bought before the file starts', async () => {
    const text = [Z, fill('TCS', '2024-01-02', 'sell', 1, '3500', '1', '11')].join('\n');
    const v = await validateInput({ tradesText: text, pricesText: null, today: TODAY }, async () => null);
    expect(v.report.issues.map((i) => i.code)).toContain('holdings-before-file');
  });
});

/** Tiny zip writer for hostile and unusual workbooks. */
function zip(files: Record<string, string | Buffer>): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content);
    const n = Buffer.from(name);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(8, 8);
    l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    local.push(l, n, data);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end]));
}
const sheet = (rows: string) => `<x:worksheet><x:sheetData>${rows}</x:sheetData></x:worksheet>`;
const S1 = 'xl/worksheets/sheet1.xml';

describe('xlsx reader', () => {
  it('handles prefixes, inline and rich text, entities, booleans, gaps and exponents', async () => {
    const r = await xlsxToCsv(
      zip({
        'xl/sharedStrings.xml': '<sst><si><t>M&amp;M</t></si><si><r><t>a</t></r><r><t>,b</t></r><rPh><t>zz</t></rPh></si><si/></sst>',
        [S1]: sheet(
          '<!-- note --><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="C1" t="s"><x:v>1</x:v></x:c></x:row>' +
            '<x:row r="2"><x:c r="A2"/></x:row>' +
            '<x:row r="4"><x:c t="inlineStr"><x:is><x:t>&#x20B9;1\n2&bogus;</x:t></x:is></x:c><x:c><x:v>1.1E+15</x:v></x:c><x:c><x:v>0.30000000000000004</x:v></x:c><x:c t="b"><x:v>1</x:v></x:c></x:row>',
        ),
      }),
    );
    expect(r).toEqual({ ok: true, csv: 'M&M,,"a,b"\n\n\n"₹1 2&bogus;",1100000000000000,0.3,1' });
  });

  it('shows date-formatted numbers as dates, in both Excel date systems', async () => {
    const styles =
      '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[Red]&quot;day&quot;0.00"/><numFmt numFmtId="171" formatCode="dd\\-mm\\-yyyy"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/></cellXfs></styleSheet>';
    const cells = sheet(
      '<x:row><x:c s="0"><x:v>45293</x:v></x:c><x:c s="1"><x:v>45293</x:v></x:c><x:c s="2"><x:v>45293</x:v></x:c><x:c s="3"><x:v>45293.5</x:v></x:c></x:row>',
    );
    expect(await xlsxToCsv(zip({ 'xl/styles.xml': styles, [S1]: cells }))).toEqual({
      ok: true,
      csv: '45293,2024-01-02,45293,2024-01-02T12:00:00',
    });
    const old = await xlsxToCsv(
      zip({ 'xl/workbook.xml': '<workbook><workbookPr date1904="1"/></workbook>', 'xl/styles.xml': styles, [S1]: cells }),
    );
    expect(old.ok && old.csv.split(',')[1]).toBe('2028-01-03');
  });

  it('stops zip bombs, row floods and damaged or protected files with a clear message', async () => {
    const fail = async (b: Uint8Array) => {
      const r = await xlsxToCsv(b);
      return r.ok ? 'ok' : r.message;
    };
    expect(await fail(zip({ [S1]: Buffer.alloc(80 * 1024 * 1024, 0x20) }))).toMatch(/too large once unzipped/);
    expect(await fail(zip({ [S1]: sheet('<x:row><x:c><x:v>1</x:v></x:c></x:row>'.repeat(50_200)) }))).toMatch(/more than 50,000 data rows/);
    expect(await fail(zip({ [S1]: sheet('<x:row r="99999999"></x:row>') }))).toMatch(/not a readable Excel/);
    expect(await fail(zip({ [S1]: sheet('') }))).toMatch(/no data/);
    expect(await fail(zip({ 'a.txt': 'x' }))).toMatch(/not a readable Excel/);
    expect(await fail(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toMatch(/not a readable Excel/);
    expect(await fail(new Uint8Array([0xd0, 0xcf, 0x11]))).toMatch(/password-protected/);
    expect(await fail(new Uint8Array())).toMatch(/empty/);
    expect(await fail(new Uint8Array(5 * 1024 * 1024 + 1))).toMatch(/5 MB/);
    const cut = zip({ [S1]: sheet('<x:row><x:c><x:v>1</x:v></x:c></x:row>') });
    cut.fill(0xff, 30 + S1.length, 30 + S1.length + 10);
    expect(await fail(cut)).toMatch(/not a readable Excel/);
  });

  it('allows .xlsx for trades only', () => {
    expect(checkCsvFileMeta('t.XLSX', 10, 'csv-or-xlsx').ok).toBe(true);
    expect(checkCsvFileMeta('t.xlsx', 10).ok).toBe(false);
    const r = checkCsvFileMeta('t.pdf', 10, 'csv-or-xlsx');
    expect(!r.ok && r.message).toContain('not a .csv or .xlsx file');
  });
});
