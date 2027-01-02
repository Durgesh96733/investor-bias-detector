import { z } from 'zod';
import type { BrokerId } from '../core/brokers';
import { MAX_FILE_BYTES } from '../core/csv';
import { isIsoDate } from '../core/dates';
import type { AnalysisResult } from '../core/analyze';
import type { CostMethod, Issue } from '../core/types';

/** Messages between the UI thread and the analysis worker. Plain data only. */

export interface ValidationReport {
  totalRows: number;
  /** Rows that passed value checks and the no-short-selling check (duplicates kept). */
  acceptedRows: number;
  /** Broker rows that are not equity trades (cancelled, F&O, repeated). */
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

/* ---- zod schemas: both ends validate what they receive ---- */

const runInput = {
  tradesText: z.string().max(MAX_FILE_BYTES),
  pricesText: z.string().max(MAX_FILE_BYTES).nullable(),
  today: z.string().refine(isIsoDate),
};
const id = z.number().int().nonnegative();

export const workerRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('validate'), id, ...runInput }).strict(),
  z
    .object({
      type: z.literal('analyze'),
      id,
      ...runInput,
      method: z.enum(['average', 'fifo']),
      dropDuplicates: z.boolean(),
      budgetMs: z.number().int().min(1000).max(ANALYSIS_BUDGET_MS),
    })
    .strict(),
]);

const obj = z.custom<object>((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
const reportShape = z
  .object({ totalRows: z.number(), acceptedRows: z.number(), skippedRows: z.number(), issues: z.array(obj), canRun: z.boolean() })
  .loose();
const resultShape = z
  .object({
    method: z.enum(['average', 'fifo']),
    summary: obj,
    warnings: z.array(obj),
    biases: z.object({ disposition: obj, overconfidence: obj, attention: obj, anchoring: obj, holding: obj }),
  })
  .loose();

/** Envelope + key-field check of worker replies (the worker is ours, but every boundary is validated). */
export const workerResponseSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('validated'), id, report: reportShape }),
  z.object({ type: z.literal('progress'), id, stage: z.string().max(200), fraction: z.number().min(0).max(1) }),
  z.object({ type: z.literal('result'), id, result: resultShape, report: reportShape }),
  z.object({ type: z.literal('error'), id, kind: z.enum(['budget', 'error']), message: z.string().max(2000) }),
]);
