import type { AnalysisResult } from '../core/analyze';
import type { CostMethod, Issue } from '../core/types';

/** Messages between the UI thread and the analysis worker. Plain data only. */

export interface ValidationReport {
  totalRows: number;
  /** Rows that passed value checks and the no-short-selling check (duplicates kept). */
  acceptedRows: number;
  issues: Issue[];
  duplicateGroups: number[][];
  symbols: string[];
  symbolsWithoutPrices: string[];
  dateRange: { start: string; end: string } | null;
  pricesFile: { symbols: string[]; rows: number } | null;
  priceSource: string;
  priceRange: { start: string; end: string } | null;
  /** True when at least one trade can be analyzed. */
  canRun: boolean;
}

export interface RunInput {
  tradesText: string;
  pricesText: string | null;
  today: string;
}

export type WorkerRequest =
  | ({ type: 'validate'; id: number } & RunInput)
  | ({ type: 'analyze'; id: number; method: CostMethod; dropDuplicates: boolean; budgetMs: number } & RunInput);

export type WorkerResponse =
  | { type: 'validated'; id: number; report: ValidationReport }
  | { type: 'progress'; id: number; stage: string; fraction: number }
  | { type: 'result'; id: number; result: AnalysisResult; report: ValidationReport }
  | { type: 'error'; id: number; kind: 'budget' | 'error'; message: string };

export const ANALYSIS_BUDGET_MS = 30_000;
