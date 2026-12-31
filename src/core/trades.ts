import { z } from 'zod';
import { BROKER_LABELS, CANONICAL_HEADER, convertBrokerTable, mergeFills, type BrokerId } from './brokers';
import { MAX_DATA_ROWS, parseCsv, parseDecimal, type CsvLimits, type Delimiter } from './csv';
import { isIsoDate } from './dates';
import { isValidSymbol, normalizeSymbol } from './symbols';
import type { Issue, Side, Trade } from './types';

export const REQUIRED_TRADE_COLUMNS = ['date', 'symbol', 'side', 'quantity', 'price'] as const;
export const OPTIONAL_TRADE_COLUMNS = ['fees', 'id'] as const;
export const MIN_TRADE_DATE = '1990-01-01';
const MAX_QUANTITY = 1_000_000_000;
const MAX_PRICE = 10_000_000;
const MAX_FEES = 10_000_000_000;

type Ctx = z.RefinementCtx;

function numberField(allowComma: boolean, required: boolean) {
  return z.string().transform((raw, ctx: Ctx): number => {
    if (raw.trim() === '') {
      if (required) ctx.addIssue({ code: 'custom', message: 'is required' });
      return required ? Number.NaN : 0;
    }
    const v = parseDecimal(raw, allowComma);
    if (v === null) {
      ctx.addIssue({ code: 'custom', message: 'must be a plain number (digits with an optional decimal point)' });
      return Number.NaN;
    }
    return v;
  });
}

function makeSchemas(allowComma: boolean) {
  return {
    date: z.string().trim().min(1, 'is required').refine(isIsoDate, 'must be a real calendar date in YYYY-MM-DD format'),
    symbol: z
      .string()
      .trim()
      .min(1, 'is required')
      .max(40, 'is too long')
      .transform(normalizeSymbol)
      .refine(isValidSymbol, 'must be an NSE symbol (A–Z, 0–9, & or -, max 20 characters)'),
    side: z
      .string()
      .trim()
      .toUpperCase()
      .pipe(z.enum(['BUY', 'SELL'], 'must be BUY or SELL')),
    quantity: numberField(allowComma, true).pipe(
      z.number().positive('must be greater than 0').max(MAX_QUANTITY, 'is unrealistically large').int('must be a whole number'),
    ),
    price: numberField(allowComma, true).pipe(z.number().positive('must be greater than 0').max(MAX_PRICE, 'is unrealistically large')),
    fees: numberField(allowComma, false).pipe(z.number().min(0, 'must be 0 or more').max(MAX_FEES, 'is unrealistically large')),
    id: z.string().trim().max(64, 'is too long'),
  };
}

export interface ParsedTrades {
  ok: boolean;
  delimiter: Delimiter | null;
  totalRows: number;
  trades: Trade[];
  issues: Issue[];
  /** Set when the file is a recognised broker export. */
  broker: BrokerId | null;
  /** Broker rows that are not equity trades (already explained in `issues`). */
  skippedRows: number;
  /** Groups (2+) of spreadsheet rows that are exact duplicates of each other. */
  duplicateGroups: number[][];
}

function preview(raw: string): string {
  const s = raw.length > 24 ? `${raw.slice(0, 24)}…` : raw;
  return s === '' ? '(blank)' : `"${s}"`;
}

function fatal(message: string, row: number | null = null): ParsedTrades {
  return {
    ok: false,
    delimiter: null,
    totalRows: 0,
    trades: [],
    issues: [{ severity: 'error', code: 'file', row, column: null, message }],
    broker: null,
    skippedRows: 0,
    duplicateGroups: [],
  };
}

export interface TradeParseOptions extends CsvLimits {
  /** Local date (YYYY-MM-DD) used to reject future trades. */
  today: string;
}

export function parseTradesCsv(text: string, opts: TradeParseOptions): ParsedTrades {
  const parsed = parseCsv(text, { maxRows: MAX_DATA_ROWS, ...opts });
  if (!parsed.ok) return fatal(parsed.message, parsed.row);
  const { delimiter } = parsed.table;
  const broker = convertBrokerTable(parsed.table);
  const header: readonly string[] = broker ? CANONICAL_HEADER : parsed.table.header;
  const records = broker ? broker.records : parsed.table.records;

  const seen = new Set<string>();
  for (const h of header) {
    if (h === '') return fatal('The header row has an empty column name.', 1);
    if (seen.has(h)) return fatal(`The header row has the column "${h}" twice.`, 1);
    seen.add(h);
  }
  const missing = REQUIRED_TRADE_COLUMNS.filter((c) => !seen.has(c));
  if (missing.length > 0) {
    return fatal(
      `Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected header: date,symbol,side,quantity,price,fees — or upload a Zerodha tradebook or Groww order history as downloaded.`,
      1,
    );
  }
  if (records.length === 0 && !broker?.skippedRows) return fatal('The file has a header but no data rows.', 1);

  const issues: Issue[] = [...(broker?.issues ?? [])];
  if (broker) {
    issues.push({
      severity: 'warning',
      code: 'broker-no-fees',
      row: null,
      column: 'fees',
      message: `A ${BROKER_LABELS[broker.broker]} does not list charges, so fees count as 0 and returns look slightly better than they were.`,
    });
  }
  const known = new Set<string>([...REQUIRED_TRADE_COLUMNS, ...OPTIONAL_TRADE_COLUMNS]);
  const extra = header.filter((h) => !known.has(h));
  if (extra.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'extra-columns',
      row: 1,
      column: null,
      message: `Ignoring unknown column${extra.length > 1 ? 's' : ''}: ${extra.join(', ')}.`,
    });
  }

  const col = new Map(header.map((h, i) => [h, i] as const));
  const schemas = makeSchemas(delimiter === ';');
  const valid: Trade[] = [];

  for (const rec of records) {
    if (rec.cells.length > header.length) {
      issues.push({
        severity: 'error',
        code: 'column-count',
        row: rec.row,
        column: null,
        message: `Row ${rec.row}: has ${rec.cells.length} values but the header has ${header.length}. Quote values that contain the delimiter. Row rejected.`,
      });
      continue;
    }
    const cell = (name: string): string => {
      const idx = col.get(name);
      return idx === undefined ? '' : (rec.cells[idx] ?? '');
    };
    const rowErrors: Issue[] = [];
    const take = <T>(name: keyof typeof schemas, schema: z.ZodType<T, string>): T | undefined => {
      const raw = cell(name);
      const r = schema.safeParse(raw);
      if (r.success) return r.data;
      const msg = r.error.issues[0]?.message ?? 'is invalid';
      rowErrors.push({
        severity: 'error',
        code: 'invalid-value',
        row: rec.row,
        column: name,
        message: `Row ${rec.row}, column "${broker?.columnNames[name] ?? name}": ${msg} (got ${preview(raw)}).`,
      });
      return undefined;
    };
    const date = take('date', schemas.date);
    const symbol = take('symbol', schemas.symbol);
    const side = take('side', schemas.side) as Side | undefined;
    const quantity = take('quantity', schemas.quantity);
    const price = take('price', schemas.price);
    const fees = take('fees', schemas.fees);
    const id = col.has('id') ? take('id', schemas.id) : '';

    if (date !== undefined && date > opts.today) {
      rowErrors.push({
        severity: 'error',
        code: 'future-date',
        row: rec.row,
        column: 'date',
        message: `Row ${rec.row}, column "date": ${date} is in the future.`,
      });
    } else if (date !== undefined && date < MIN_TRADE_DATE) {
      rowErrors.push({
        severity: 'error',
        code: 'old-date',
        row: rec.row,
        column: 'date',
        message: `Row ${rec.row}, column "date": ${date} is before ${MIN_TRADE_DATE}.`,
      });
    }
    if (quantity !== undefined && price !== undefined && fees !== undefined && fees > quantity * price) {
      rowErrors.push({
        severity: 'error',
        code: 'fees-exceed-value',
        row: rec.row,
        column: 'fees',
        message: `Row ${rec.row}, column "fees": fees (${fees}) are larger than the trade value (${round2(quantity * price)}).`,
      });
    }
    if (
      rowErrors.length > 0 ||
      date === undefined ||
      symbol === undefined ||
      side === undefined ||
      quantity === undefined ||
      price === undefined ||
      fees === undefined ||
      id === undefined
    ) {
      issues.push(...rowErrors.map((e) => ({ ...e, message: `${e.message} Row rejected.` })));
      continue;
    }
    valid.push({ row: rec.row, date, symbol, side, quantity, price, fees, id: id === '' ? null : id });
  }

  // A Zerodha row is one fill of an order. Broker order ids tell separate orders apart, so only rows without one can be copies.
  const trades = broker?.broker === 'zerodha' ? mergeFills(valid) : valid;
  const duplicateGroups = findDuplicates(broker ? trades.filter((t) => t.id === null) : trades);
  for (const g of duplicateGroups) {
    issues.push({
      severity: 'warning',
      code: 'duplicate-rows',
      row: g[0] ?? null,
      column: null,
      message: `Rows ${g.join(', ')} are identical. Keep them if they were separate orders, or drop the copies.`,
    });
  }
  const idGroups = broker ? [] : findDuplicateIds(trades);
  for (const [id, rows] of idGroups) {
    issues.push({
      severity: 'warning',
      code: 'duplicate-id',
      row: rows[0] ?? null,
      column: 'id',
      message: `id "${id.length > 24 ? `${id.slice(0, 24)}…` : id}" appears on rows ${rows.join(', ')}.`,
    });
  }

  const skippedRows = broker?.skippedRows ?? 0;
  return {
    ok: trades.length > 0,
    delimiter,
    totalRows: records.length + skippedRows,
    trades,
    issues,
    broker: broker?.broker ?? null,
    skippedRows,
    duplicateGroups,
  };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function tradeKey(t: Trade): string {
  return `${t.date}|${t.symbol}|${t.side}|${t.quantity}|${t.price}|${t.fees}`;
}

export function findDuplicates(trades: readonly Trade[]): number[][] {
  const groups = new Map<string, number[]>();
  for (const t of trades) {
    const k = tradeKey(t);
    const g = groups.get(k);
    if (g) g.push(t.row);
    else groups.set(k, [t.row]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

function findDuplicateIds(trades: readonly Trade[]): [string, number[]][] {
  const ids = new Map<string, number[]>();
  for (const t of trades) {
    if (t.id === null) continue;
    const g = ids.get(t.id);
    if (g) g.push(t.row);
    else ids.set(t.id, [t.row]);
  }
  return [...ids.entries()].filter(([, rows]) => rows.length > 1);
}

/** Chronological order used everywhere: date, then BUYs before SELLs, then file order. */
export function compareTrades(a: Trade, b: Trade): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.side !== b.side) return a.side === 'BUY' ? -1 : 1;
  return a.row - b.row;
}

export interface PreparedTrades {
  trades: Trade[];
  issues: Issue[];
}

/**
 * Optionally drop exact duplicates (keeping the first), sort chronologically and
 * reject any SELL that would take a position below zero (no short selling).
 */
export function prepareTrades(input: readonly Trade[], opts: { dropDuplicates: boolean }): PreparedTrades {
  const issues: Issue[] = [];
  let list = [...input];
  if (opts.dropDuplicates) {
    const seen = new Set<string>();
    list = list.filter((t) => {
      const k = tradeKey(t);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  list.sort(compareTrades);
  const held = new Map<string, number>();
  const everBought = new Set<string>();
  const out: Trade[] = [];
  for (const t of list) {
    const q = held.get(t.symbol) ?? 0;
    if (t.side === 'BUY') {
      held.set(t.symbol, q + t.quantity);
      everBought.add(t.symbol);
      out.push(t);
      continue;
    }
    if (!everBought.has(t.symbol)) {
      issues.push({
        severity: 'error',
        code: 'sell-before-buy',
        row: t.row,
        column: 'side',
        message: `Row ${t.row}: SELL of ${t.symbol} on ${t.date} comes before any BUY. Short selling is not supported. Row rejected.`,
      });
      continue;
    }
    if (t.quantity > q) {
      issues.push({
        severity: 'error',
        code: 'oversell',
        row: t.row,
        column: 'quantity',
        message: `Row ${t.row}: sells ${t.quantity} ${t.symbol} on ${t.date} but only ${q} are held. Short selling is not supported. Row rejected.`,
      });
      continue;
    }
    held.set(t.symbol, q - t.quantity);
    out.push(t);
  }
  return { trades: out, issues };
}
