import { analyze, type AnalysisResult } from './analyze';
import type { BrokerId } from './brokers';
import { manifestSchema, parsePricesCsv, priceFileSchema, priceFileToSeries, PriceBook, type Manifest } from './prices';
import { safeParseJson } from './safeJson';
import { INDEX_SYMBOL, priceFileName } from './symbols';
import { parseTradesCsv, prepareTrades } from './trades';
import type { CostMethod, Issue, PriceSeries, RunControl, Trade } from './types';

/**
 * End-to-end steps used by the Web Worker: parse → validate → load prices → analyze.
 * I/O is injected (`fetchText`) so this stays pure and testable in Node.
 */

export type FetchText = (path: string) => Promise<string | null>;

export const MAX_PRICE_FILES = 120;

export interface LoadedPrices {
  book: PriceBook;
  manifest: Manifest | null;
  issues: Issue[];
}

function warn(code: string, message: string): Issue {
  return { severity: 'warning', code, row: null, column: null, message };
}

export async function loadManifest(fetchText: FetchText): Promise<{ manifest: Manifest | null; issue: Issue | null }> {
  const text = await fetchText('data/prices/manifest.json');
  if (text === null)
    return {
      manifest: null,
      issue: warn('no-manifest', 'Bundled price data is not available; upload a prices CSV to analyze paper gains and attention.'),
    };
  const r = safeParseJson(text, manifestSchema, 1_000_000);
  if (!r.ok) return { manifest: null, issue: warn('bad-manifest', `Bundled price manifest is invalid: ${r.message}`) };
  return { manifest: r.value, issue: null };
}

/** Load bundled series for the requested symbols (plus the index), validated with zod. */
export async function loadBundledPrices(
  fetchText: FetchText,
  manifest: Manifest | null,
  symbols: readonly string[],
): Promise<LoadedPrices> {
  const issues: Issue[] = [];
  if (!manifest) return { book: new PriceBook([]), manifest, issues };
  const available = new Set(manifest.symbols);
  const wanted = [...new Set([...symbols, manifest.index])]
    .filter((s) => available.has(s) || s === manifest.index)
    .slice(0, MAX_PRICE_FILES);
  const loaded = await Promise.all(
    wanted.map(async (sym): Promise<PriceSeries | null> => {
      const text = await fetchText(`data/prices/${priceFileName(sym)}`);
      if (text === null) {
        issues.push(warn('price-file-missing', `Price file for ${sym} could not be loaded.`));
        return null;
      }
      const r = safeParseJson(text, priceFileSchema);
      if (!r.ok || r.value.symbol !== sym) {
        issues.push(warn('price-file-invalid', `Price file for ${sym} is invalid and was skipped.`));
        return null;
      }
      return priceFileToSeries(r.value);
    }),
  );
  return { book: new PriceBook(loaded.filter((s): s is PriceSeries => s !== null)), manifest, issues };
}

export interface PipelineInput {
  tradesText: string;
  pricesText: string | null;
  today: string;
}

export interface Validated {
  trades: Trade[];
  prepared: Trade[];
  book: PriceBook;
  report: {
    totalRows: number;
    acceptedRows: number;
    skippedRows: number;
    broker: BrokerId | null;
    issues: Issue[];
    duplicateGroups: number[][];
    symbols: string[];
    symbolsWithoutPrices: string[];
    dateRange: { start: string; end: string } | null;
    pricesFile: { symbols: string[]; rows: number } | null;
    priceSource: string;
    priceRange: { start: string; end: string } | null;
    canRun: boolean;
  };
}

export async function validateInput(input: PipelineInput, fetchText: FetchText, dropDuplicates = false): Promise<Validated> {
  const parsed = parseTradesCsv(input.tradesText, { today: input.today });
  const issues: Issue[] = [...parsed.issues];
  const prepared = prepareTrades(parsed.trades, { dropDuplicates });
  issues.push(...prepared.issues);
  if (parsed.broker && prepared.issues.length > 0) {
    issues.push(
      warn(
        'holdings-before-file',
        'Some sales had no matching purchase in this file. Shares bought before the period it covers, or received through an IPO, bonus, split or transfer, are not listed in it. Those sales are left out.',
      ),
    );
  }

  let uploaded: PriceSeries[] = [];
  let pricesFile: Validated['report']['pricesFile'] = null;
  if (input.pricesText !== null) {
    const p = parsePricesCsv(input.pricesText);
    issues.push(...p.issues.map((i) => ({ ...i, message: i.row === null ? `Prices file: ${i.message}` : i.message })));
    uploaded = p.series;
    pricesFile = { symbols: p.series.map((s) => s.symbol), rows: p.series.reduce((n, s) => n + s.dates.length, 0) };
  }

  const symbols = [...new Set(prepared.trades.map((t) => t.symbol))].sort();
  const { manifest, issue } = await loadManifest(fetchText);
  if (issue && uploaded.length === 0) issues.push(issue);
  const bundled = await loadBundledPrices(fetchText, manifest, symbols);
  issues.push(...bundled.issues);
  const { book, skipped } = bundled.book.withExtra(uploaded);
  if (skipped.length > 0) {
    issues.push(
      warn('prices-overlap', `Your prices file also covers ${skipped.join(', ')}; the bundled adjusted prices were used for these.`),
    );
  }
  const first = prepared.trades[0];
  const last = prepared.trades[prepared.trades.length - 1];
  return {
    trades: parsed.trades,
    prepared: prepared.trades,
    book,
    report: {
      totalRows: parsed.totalRows,
      acceptedRows: prepared.trades.reduce((n, t) => n + (t.fills ?? 1), 0),
      skippedRows: parsed.skippedRows,
      broker: parsed.broker,
      issues,
      duplicateGroups: parsed.duplicateGroups,
      symbols,
      symbolsWithoutPrices: symbols.filter((s) => !book.has(s)),
      dateRange: first && last ? { start: first.date, end: last.date } : null,
      pricesFile,
      priceSource: manifest?.source ?? 'none',
      priceRange: manifest ? { start: manifest.start, end: manifest.end } : null,
      canRun: prepared.trades.length > 0,
    },
  };
}

export async function runPipeline(
  input: PipelineInput & { method: CostMethod; dropDuplicates: boolean },
  fetchText: FetchText,
  ctl?: RunControl,
): Promise<{ result: AnalysisResult; report: Validated['report'] }> {
  ctl?.onProgress?.({ stage: 'Validating & loading prices', fraction: 0 });
  const v = await validateInput(input, fetchText, input.dropDuplicates);
  if (!v.report.canRun) throw new Error('No valid trades to analyze.');
  const result = analyze({ trades: v.prepared, prices: v.book, method: input.method, indexSymbol: INDEX_SYMBOL }, ctl);
  return { result, report: v.report };
}
