import { computeAnchoring, type AnchoringDetails } from './anchoring';
import { computeAttention, type AttentionDetails } from './attention';
import { toCsv, type CsvCell } from './csv';
import { computeDisposition, type DispositionDetails } from './disposition';
import { computeHolding, type HoldingDetails } from './holding';
import { runLedger } from './ledger';
import { computeOverconfidence, type OverconfidenceDetails } from './overconfidence';
import { detectSeriesSplits, type PriceBook } from './prices';
import { makeTicker, type BiasResult } from './result';
import { INDEX_SYMBOL } from './symbols';
import type { CostMethod, Issue, RunControl, Trade } from './types';

export const MAX_ANALYSIS_TRADES = 50_000;
/** Trade price vs that day's adjusted close outside this band suggests an unadjusted price. */
export const TRADE_CLOSE_BAND: readonly [number, number] = [0.6, 1 / 0.6];

export interface AnalysisInput {
  /** Output of prepareTrades: sorted, no oversells. */
  trades: readonly Trade[];
  prices: PriceBook;
  method: CostMethod;
  indexSymbol?: string;
}

export interface AnalysisResult {
  method: CostMethod;
  summary: { trades: number; symbols: number; start: string; end: string };
  warnings: Issue[];
  biases: {
    disposition: BiasResult<DispositionDetails>;
    overconfidence: BiasResult<OverconfidenceDetails>;
    attention: BiasResult<AttentionDetails>;
    anchoring: BiasResult<AnchoringDetails>;
    holding: BiasResult<HoldingDetails>;
  };
}

function list(xs: readonly string[], max = 12): string {
  return xs.length <= max ? xs.join(', ') : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`;
}

/** Data-quality warnings: missing prices, out-of-range dates, split signs. */
export function dataQualityWarnings(trades: readonly Trade[], book: PriceBook, indexSymbol: string): Issue[] {
  const out: Issue[] = [];
  const symbols = [...new Set(trades.map((t) => t.symbol))].sort();
  const noData = symbols.filter((s) => !book.has(s));
  if (noData.length > 0) {
    out.push({
      severity: 'warning',
      code: 'no-price-data',
      row: null,
      column: 'symbol',
      message: `No price data for ${list(noData)}. Upload a prices CSV (date,symbol,close,volume) to include them in paper gain/loss and attention tests; they are valued at their last trade price for returns.`,
    });
  }
  const outside = trades.filter((t) => book.has(t.symbol) && !book.covers(t.symbol, t.date));
  if (outside.length > 0) {
    const syms = [...new Set(outside.map((t) => t.symbol))].sort();
    out.push({
      severity: 'warning',
      code: 'outside-price-range',
      row: outside[0]?.row ?? null,
      column: 'date',
      message: `${outside.length} trade(s) fall outside the available price-data range (${list(syms)}; first on row ${outside[0]?.row}). Those dates are excluded from paper gain/loss.`,
    });
  }
  if (!book.has(indexSymbol)) {
    out.push({
      severity: 'warning',
      code: 'no-index',
      row: null,
      column: null,
      message: 'NIFTY 50 index data is not loaded, so the index comparison is unavailable.',
    });
  }
  const splitSyms = new Set<string>();
  let start = '9999-12-31';
  let end = '';
  for (const t of trades) {
    if (t.date < start) start = t.date;
    if (t.date > end) end = t.date;
  }
  for (const sym of symbols) {
    const s = book.get(sym);
    if (!s) continue;
    if (detectSeriesSplits(s).some((e) => e.date >= start && e.date <= end)) splitSyms.add(sym);
  }
  const mismatched = new Set<string>();
  for (const t of trades) {
    const s = book.get(t.symbol);
    if (!s) continue;
    const i = book.indexAsOf(t.symbol, t.date);
    if (i < 0 || s.dates[i] !== t.date) continue;
    const ratio = t.price / (s.close[i] as number);
    if (ratio < TRADE_CLOSE_BAND[0] || ratio > TRADE_CLOSE_BAND[1]) mismatched.add(t.symbol);
  }
  if (splitSyms.size > 0) {
    out.push({
      severity: 'warning',
      code: 'split-in-prices',
      row: null,
      column: null,
      message: `A large overnight price jump (likely an unadjusted split or bonus) was found in the price data for ${list([...splitSyms].sort())}. Results for these symbols may be distorted.`,
    });
  }
  if (mismatched.size > 0) {
    out.push({
      severity: 'warning',
      code: 'unadjusted-trade-prices',
      row: null,
      column: 'price',
      message: `Some trade prices differ from that day's split-adjusted close by more than 40% for ${list([...mismatched].sort())}. Prices are adjusted for splits and bonuses; unadjusted trade prices around a corporate action can distort results.`,
    });
  }
  return out;
}

export function analyze(input: AnalysisInput, ctl?: RunControl): AnalysisResult {
  const { trades, prices, method } = input;
  if (trades.length > MAX_ANALYSIS_TRADES) throw new Error(`Too many trades (max ${MAX_ANALYSIS_TRADES}).`);
  const indexSymbol = input.indexSymbol ?? INDEX_SYMBOL;
  const tick = makeTicker(ctl);
  const stage = (name: string, f: number) => {
    tick(name, f);
    ctl?.onProgress?.({ stage: name, fraction: f });
  };

  stage('Building ledger', 0);
  const ledger = runLedger(trades, method);
  const sub = (lo: number, hi: number) => (name: string, f: number) => tick(name, lo + (hi - lo) * f);

  stage('Disposition effect', 0.05);
  const disposition = computeDisposition(ledger, prices, sub(0.05, 0.25));
  stage('Overconfidence', 0.25);
  const overconfidence = computeOverconfidence(trades, prices, indexSymbol, sub(0.25, 0.5));
  stage('Attention buying', 0.5);
  const attention = computeAttention(trades, prices, sub(0.5, 0.8));
  stage('Anchoring', 0.8);
  const anchoring = computeAnchoring(trades, ledger, prices, sub(0.8, 0.95));
  stage('Holding periods', 0.95);
  const holding = computeHolding(ledger, sub(0.95, 1));
  const warnings = dataQualityWarnings(trades, prices, indexSymbol);
  stage('Done', 1);

  return {
    method,
    summary: {
      trades: trades.length,
      symbols: new Set(trades.map((t) => t.symbol)).size,
      start: trades[0]?.date ?? '',
      end: trades[trades.length - 1]?.date ?? '',
    },
    warnings,
    biases: { disposition, overconfidence, attention, anchoring, holding },
  };
}

/** Flat metrics export (formula-injection safe via toCsv). */
export function metricsCsv(r: AnalysisResult): string {
  const rows: CsvCell[][] = [];
  const add = (bias: string, metric: string, value: CsvCell) => rows.push([bias, metric, value]);
  add('summary', 'cost_method', r.method);
  add('summary', 'trades', r.summary.trades);
  add('summary', 'symbols', r.summary.symbols);
  add('summary', 'start', r.summary.start);
  add('summary', 'end', r.summary.end);
  for (const b of Object.values(r.biases) as BiasResult<object>[]) {
    add(b.id, 'status', b.status);
    add(b.id, 'score', b.score);
    add(b.id, 'confidence', b.confidence);
    add(b.id, 'headline', b.headline);
    for (const [k, v] of Object.entries(b.details)) {
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v === null) add(b.id, k, v);
    }
  }
  const d = r.biases.disposition.details;
  if (d.test) {
    add('disposition', 'z', d.test.z);
    add('disposition', 'p_value', d.test.p);
  }
  for (const rs of r.biases.anchoring.details.round) {
    add('anchoring', `round_${rs.multiple}_share`, rs.share);
    add('anchoring', `round_${rs.multiple}_expected`, rs.expected);
  }
  return toCsv(['bias', 'metric', 'value'], rows);
}
