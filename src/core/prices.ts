import { z } from 'zod';
import { parseCsv, parseDecimal } from './csv';
import { isIsoDate } from './dates';
import { isValidSymbol, normalizeSymbol } from './symbols';
import type { Issue, PriceBar, PriceSeries } from './types';

export const MAX_SERIES_LENGTH = 20_000;
/** Prices files hold many symbols × days, so they get a larger row cap than trades (size cap still 5 MB). */
export const MAX_PRICE_ROWS = 200_000;

const isoDate = z.string().refine(isIsoDate, 'must be a YYYY-MM-DD date');

/** On-disk format of public/data/prices/<SYMBOL>.json */
export const priceFileSchema = z
  .object({
    symbol: z.string().refine(isValidSymbol, 'invalid symbol'),
    dates: z.array(isoDate).min(1).max(MAX_SERIES_LENGTH),
    close: z.array(z.number().positive().finite()).max(MAX_SERIES_LENGTH),
    volume: z.array(z.number().min(0).finite()).max(MAX_SERIES_LENGTH),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.close.length !== v.dates.length || v.volume.length !== v.dates.length) {
      ctx.addIssue({ code: 'custom', message: 'dates, close and volume must have the same length' });
      return;
    }
    for (let i = 1; i < v.dates.length; i++) {
      if ((v.dates[i] as string) <= (v.dates[i - 1] as string)) {
        ctx.addIssue({ code: 'custom', message: `dates must be strictly increasing (index ${i})`, path: ['dates', i] });
        return;
      }
    }
  });

export type PriceFile = z.infer<typeof priceFileSchema>;

export const manifestSchema = z
  .object({
    version: z.literal(1),
    source: z.string().max(100),
    index: z.string().refine(isValidSymbol),
    symbols: z.array(z.string().refine(isValidSymbol)).max(500),
    start: isoDate,
    end: isoDate,
    lastUpdated: z.string().max(40),
  })
  .strict();

export type Manifest = z.infer<typeof manifestSchema>;

/** Fast immutable lookup over daily price series. All lookups are "as of" a date. */
export class PriceBook {
  private readonly map: Map<string, PriceSeries>;

  constructor(series: Iterable<PriceSeries>) {
    this.map = new Map();
    for (const s of series) this.map.set(s.symbol, s);
  }

  has(symbol: string): boolean {
    return this.map.has(symbol);
  }

  get(symbol: string): PriceSeries | undefined {
    return this.map.get(symbol);
  }

  symbols(): string[] {
    return [...this.map.keys()].sort();
  }

  /** Index of the last bar dated on or before `asOf`, or −1. Binary search. */
  indexAsOf(symbol: string, asOf: string): number {
    const s = this.map.get(symbol);
    if (!s) return -1;
    let lo = 0;
    let hi = s.dates.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((s.dates[mid] as string) <= asOf) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans;
  }

  /**
   * Last available close on or before `asOf` (holidays fall back to the prior
   * trading day). Never returns a later bar — this is the look-ahead guard.
   */
  asOf(symbol: string, asOf: string): PriceBar | null {
    const i = this.indexAsOf(symbol, asOf);
    if (i < 0) return null;
    const s = this.map.get(symbol) as PriceSeries;
    const date = s.dates[i] as string;
    if (date > asOf) throw new Error('look-ahead violation'); // unreachable by construction
    return { date, close: s.close[i] as number };
  }

  /** True when `date` lies within the series' first..last date (inclusive). */
  covers(symbol: string, date: string): boolean {
    const s = this.map.get(symbol);
    if (!s || s.dates.length === 0) return false;
    return date >= (s.dates[0] as string) && date <= (s.dates[s.dates.length - 1] as string);
  }

  range(symbol: string): { start: string; end: string } | null {
    const s = this.map.get(symbol);
    if (!s || s.dates.length === 0) return null;
    return { start: s.dates[0] as string, end: s.dates[s.dates.length - 1] as string };
  }

  /** New book with extra series added; symbols already present are kept. */
  withExtra(extra: Iterable<PriceSeries>): { book: PriceBook; skipped: string[] } {
    const merged = new Map(this.map);
    const skipped: string[] = [];
    for (const s of extra) {
      if (merged.has(s.symbol)) skipped.push(s.symbol);
      else merged.set(s.symbol, s);
    }
    return { book: new PriceBook(merged.values()), skipped };
  }
}

export function priceFileToSeries(f: PriceFile): PriceSeries {
  return { symbol: f.symbol, dates: f.dates, close: f.close, volume: f.volume };
}

export interface ParsedPrices {
  ok: boolean;
  series: PriceSeries[];
  issues: Issue[];
}

/** Parse a user prices CSV: date,symbol,close,volume (volume optional). */
export function parsePricesCsv(text: string): ParsedPrices {
  const parsed = parseCsv(text, { maxRows: MAX_PRICE_ROWS });
  const fail = (message: string, row: number | null = null): ParsedPrices => ({
    ok: false,
    series: [],
    issues: [{ severity: 'error', code: 'file', row, column: null, message }],
  });
  if (!parsed.ok) return fail(parsed.message, parsed.row);
  const { header, records, delimiter } = parsed.table;
  const col = new Map(header.map((h, i) => [h, i] as const));
  const missing = ['date', 'symbol', 'close'].filter((c) => !col.has(c));
  if (missing.length > 0)
    return fail(`Prices file is missing column(s): ${missing.join(', ')}. Expected header: date,symbol,close,volume`, 1);
  if (records.length === 0) return fail('The prices file has a header but no data rows.', 1);

  const allowComma = delimiter === ';';
  const rowSchema = z.object({
    date: isoDate,
    symbol: z.string().max(40).transform(normalizeSymbol).refine(isValidSymbol, 'must be an NSE symbol'),
    close: z.number({ error: 'must be a plain number' }).positive('must be greater than 0').max(10_000_000).finite(),
    volume: z.number({ error: 'must be a plain number' }).min(0, 'must be 0 or more').finite(),
  });

  const issues: Issue[] = [];
  const bySymbol = new Map<string, Map<string, { close: number; volume: number; row: number }>>();
  for (const rec of records) {
    const get = (name: string): string => {
      const idx = col.get(name);
      return idx === undefined ? '' : (rec.cells[idx] ?? '').trim();
    };
    const num = (raw: string, blankAs: number | null): number | undefined => {
      if (raw === '') return blankAs ?? undefined;
      return parseDecimal(raw, allowComma) ?? undefined;
    };
    const r = rowSchema.safeParse({
      date: get('date'),
      symbol: get('symbol'),
      close: num(get('close'), null),
      volume: num(get('volume'), 0),
    });
    if (!r.success) {
      const first = r.error.issues[0];
      const column = String(first?.path[0] ?? '');
      issues.push({
        severity: 'error',
        code: 'invalid-value',
        row: rec.row,
        column,
        message: `Prices row ${rec.row}, column "${column}": ${first?.message ?? 'invalid'}. Row rejected.`,
      });
      continue;
    }
    const { date, symbol, close, volume } = r.data;
    let m = bySymbol.get(symbol);
    if (!m) {
      m = new Map();
      bySymbol.set(symbol, m);
    }
    const prev = m.get(date);
    if (prev) {
      issues.push({
        severity: 'error',
        code: 'duplicate-price',
        row: rec.row,
        column: 'date',
        message: `Prices row ${rec.row}: ${symbol} on ${date} already appears on row ${prev.row}. Row rejected.`,
      });
      continue;
    }
    m.set(date, { close, volume, row: rec.row });
  }
  const series: PriceSeries[] = [];
  for (const [symbol, m] of bySymbol) {
    const dates = [...m.keys()].sort();
    series.push({
      symbol,
      dates,
      close: dates.map((d) => (m.get(d) as { close: number }).close),
      volume: dates.map((d) => (m.get(d) as { volume: number }).volume),
    });
  }
  series.sort((a, b) => (a.symbol < b.symbol ? -1 : 1));
  return { ok: series.length > 0, series, issues };
}

export interface SplitEvent {
  symbol: string;
  date: string;
  ratio: number;
}

/**
 * Overnight close ratio outside [0.55, 1.8] — far beyond NSE circuit limits —
 * signals an unadjusted split/bonus in the series.
 */
export function detectSeriesSplits(s: PriceSeries): SplitEvent[] {
  const out: SplitEvent[] = [];
  for (let i = 1; i < s.dates.length; i++) {
    const ratio = (s.close[i] as number) / (s.close[i - 1] as number);
    if (ratio > 1.8 || ratio < 0.55) out.push({ symbol: s.symbol, date: s.dates[i] as string, ratio });
  }
  return out;
}
