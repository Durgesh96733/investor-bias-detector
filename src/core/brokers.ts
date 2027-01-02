import { parseDecimal, type CsvRecord, type CsvTable } from './csv';
import { isIsoDate } from './dates';
import type { Issue, Trade } from './types';

/**
 * Recognises broker trade exports by their column names (never by file name) and
 * maps them onto this app's columns, so the normal row validation applies.
 *
 * Zerodha: Console → Reports → Tradebook (CSV or XLSX), one row per fill.
 * Groww: Reports → Stocks order history (XLSX), one row per order; has the order
 * value instead of a price. Neither file contains charges.
 */

export type BrokerId = 'zerodha' | 'groww';

export const BROKER_LABELS: Record<BrokerId, string> = { zerodha: 'Zerodha tradebook', groww: 'Groww order history' };

/** Broker files can carry client details above the table; look this far for the header. */
const HEADER_SEARCH_RECORDS = 40;

const SIGNATURES: Record<BrokerId, readonly string[]> = {
  zerodha: ['symbol', 'tradedate', 'tradetype', 'quantity', 'price', 'tradeid', 'orderid'],
  groww: ['symbol', 'type', 'quantity', 'value', 'exchangeorderid', 'executiondateandtime', 'orderstatus'],
};

export const CANONICAL_HEADER = ['date', 'symbol', 'side', 'quantity', 'price', 'id'] as const;
type Canonical = (typeof CANONICAL_HEADER)[number];

export interface BrokerTable {
  broker: BrokerId;
  records: CsvRecord[];
  /** The broker's own column name for each of our columns, used in error messages. */
  columnNames: Partial<Record<string, string>>;
  issues: Issue[];
  /** Rows that are not equity trades (cancelled orders, F&O, repeated rows). */
  skippedRows: number;
}

/** "Trade Date", "trade_date" and "TradeDate" → "tradedate". */
function headerKey(raw: string): string {
  let out = '';
  for (const ch of raw.slice(0, 64).toLowerCase()) if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
  return out;
}

export function detectBroker(table: CsvTable): { broker: BrokerId; header: string[]; dataFrom: number } | null {
  const candidates = [table.header, ...table.records.slice(0, HEADER_SEARCH_RECORDS).map((r) => r.cells)];
  for (let i = 0; i < candidates.length; i++) {
    const header = candidates[i] as string[];
    const keys = new Set(header.map(headerKey));
    for (const broker of ['zerodha', 'groww'] as const) {
      if (SIGNATURES[broker].every((k) => keys.has(k))) return { broker, header, dataFrom: i };
    }
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function firstToken(raw: string): string {
  const s = raw.trim().slice(0, 40);
  const head = s.slice(0, 10);
  return isIsoDate(head) && (s.length === 10 || s[10] === 'T' || s[10] === ' ') ? head : s;
}

/** Splits "02-01-2024 …", "02/01/2024 …" or "02 Jan 2024 …" into day, month, year text. */
function dayFirstParts(raw: string): { day: string; month: string; year: string; named: boolean } | null {
  const parts: string[] = [];
  let cur = '';
  for (const ch of raw.trim().slice(0, 40)) {
    if (ch === '-' || ch === '/' || ch === ' ' || ch === ',') {
      if (cur !== '') parts.push(cur);
      cur = '';
      if (parts.length === 3) break;
    } else cur += ch;
  }
  if (cur !== '' && parts.length < 3) parts.push(cur);
  const [day, month, year] = parts;
  if (!day || !month || !year || year.length !== 4 || day.length > 2) return null;
  const m = month.length >= 3 ? MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1 : 0;
  if (m > 0) return { day, month: String(m), year, named: true };
  return month.length <= 2 ? { day, month, year, named: false } : null;
}

/**
 * ISO dates (with or without a time) are always accepted. Day-first dates are used
 * by Groww only, and only when the whole file is consistent with day-first: a month
 * above 12 means a spreadsheet rewrote the dates, so none of them can be trusted.
 */
function makeDateReader(broker: BrokerId, raws: readonly string[]): (raw: string) => string {
  const dayFirst =
    broker === 'groww' &&
    raws.every((r) => {
      const p = dayFirstParts(r);
      return !p || p.named || !(Number(p.month) > 12);
    });
  return (raw) => {
    const token = firstToken(raw);
    if (isIsoDate(token) || broker !== 'groww') return token;
    const p = dayFirstParts(raw);
    if (!p || (!p.named && !dayFirst)) return token;
    const iso = `${p.year}-${p.month.padStart(2, '0')}-${p.day.padStart(2, '0')}`;
    return isIsoDate(iso) ? iso : token;
  };
}

/** Removes floating-point noise such as 499.99999999999994. */
function clean(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

/** "1.1E+15" is an id a spreadsheet has rounded: different orders can share it. */
function reliableId(raw: string): string {
  const s = raw.trim();
  return s.toUpperCase().includes('E+') ? '' : s;
}

function skipped(code: string, first: number, message: string): Issue {
  return { severity: 'warning', code, row: first, column: null, message };
}

/** Returns null when the table is not a known broker export. */
export function convertBrokerTable(table: CsvTable): BrokerTable | null {
  const found = detectBroker(table);
  if (!found) return null;
  const { broker, header, dataFrom } = found;
  const allowComma = table.delimiter === ';';
  const col = new Map<string, number>();
  header.forEach((h, i) => {
    const k = headerKey(h);
    if (!col.has(k)) col.set(k, i);
  });
  const source: Record<Canonical, string> =
    broker === 'zerodha'
      ? { date: 'tradedate', symbol: 'symbol', side: 'tradetype', quantity: 'quantity', price: 'price', id: 'orderid' }
      : { date: 'executiondateandtime', symbol: 'symbol', side: 'type', quantity: 'quantity', price: 'value', id: 'exchangeorderid' };
  const get = (r: CsvRecord, key: string): string => {
    const i = col.get(key);
    return i === undefined ? '' : (r.cells[i] ?? '').trim();
  };

  // Notes and totals under the table have no symbol, date or quantity.
  const rows = table.records
    .slice(dataFrom)
    .filter((r) => get(r, source.symbol) !== '' || get(r, source.date) !== '' || get(r, source.quantity) !== '');
  const readDate = makeDateReader(
    broker,
    rows.map((r) => get(r, source.date)),
  );

  const out: CsvRecord[] = [];
  const notEquity: number[] = [];
  const notExecuted: number[] = [];
  const statuses = new Set<string>();
  const repeated: number[] = [];
  const seen = new Set<string>();

  for (const r of rows) {
    if (broker === 'zerodha') {
      const segment = get(r, 'segment').toUpperCase();
      if (segment !== '' && segment !== 'EQ') {
        notEquity.push(r.row);
        continue;
      }
      const tradeId = reliableId(get(r, 'tradeid'));
      if (tradeId !== '') {
        const key = JSON.stringify([get(r, 'tradedate'), get(r, 'exchange'), get(r, 'symbol'), get(r, 'tradetype'), tradeId]);
        if (seen.has(key)) {
          repeated.push(r.row);
          continue;
        }
        seen.add(key);
      }
    } else {
      const status = get(r, 'orderstatus');
      const s = status.toLowerCase();
      if (s !== 'executed' && s !== 'complete' && s !== 'completed') {
        notExecuted.push(r.row);
        if (statuses.size < 5) statuses.add(status === '' ? '(blank)' : status.slice(0, 24));
        continue;
      }
      if (reliableId(get(r, 'exchangeorderid')) !== '') {
        const key = JSON.stringify(r.cells);
        if (seen.has(key)) {
          repeated.push(r.row);
          continue;
        }
        seen.add(key);
      }
    }
    let price = get(r, source.price);
    if (broker === 'groww') {
      const value = parseDecimal(price, allowComma);
      const quantity = parseDecimal(get(r, 'quantity'), allowComma);
      if (value !== null && quantity !== null && quantity > 0) price = String(clean(value / quantity));
    }
    out.push({
      row: r.row,
      cells: [
        readDate(get(r, source.date)),
        get(r, source.symbol),
        get(r, source.side),
        get(r, source.quantity),
        price,
        reliableId(get(r, source.id)),
      ],
    });
  }

  const issues: Issue[] = [];
  const count = (rowsHit: number[]) => `${rowsHit.length.toLocaleString('en-IN')} row(s)`;
  if (notEquity.length > 0)
    issues.push(
      skipped('not-equity', notEquity[0] as number, `Skipped ${count(notEquity)} outside the equity segment (F&O, currency, funds).`),
    );
  if (notExecuted.length > 0)
    issues.push(
      skipped(
        'not-executed',
        notExecuted[0] as number,
        `Skipped ${count(notExecuted)} for orders that were not executed (status: ${[...statuses].join(', ')}).`,
      ),
    );
  if (repeated.length > 0)
    issues.push(skipped('repeated-trade', repeated[0] as number, `Skipped ${count(repeated)} that repeat a trade already in the file.`));

  const columnNames: BrokerTable['columnNames'] = {};
  for (const c of CANONICAL_HEADER) columnNames[c] = header[col.get(source[c]) as number] as string;
  return { broker, records: out, columnNames, issues, skippedRows: notEquity.length + notExecuted.length + repeated.length };
}

/**
 * One order is one decision, but a tradebook lists every partial fill. Fills with the
 * same order id, day, symbol and side become one trade at the average price paid, so
 * they are not counted as separate decisions by the bias tests.
 */
export function mergeFills(trades: readonly Trade[]): Trade[] {
  const groups = new Map<string, Trade[]>();
  let solo = 0;
  for (const t of trades) {
    const key = t.id === null ? `solo-${solo++}` : JSON.stringify([t.id, t.date, t.symbol, t.side]);
    const g = groups.get(key);
    if (g) g.push(t);
    else groups.set(key, [t]);
  }
  return [...groups.values()].map((g) => {
    const first = g[0] as Trade;
    if (g.length === 1) return first;
    const quantity = g.reduce((n, t) => n + t.quantity, 0);
    const samePrice = g.every((t) => t.price === first.price);
    const price = samePrice ? first.price : clean(g.reduce((n, t) => n + t.quantity * t.price, 0) / quantity);
    return { ...first, quantity, price, fills: g.length };
  });
}
