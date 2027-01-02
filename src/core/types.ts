/** Shared domain types. Pure data — no React, no DOM. */

export type Side = 'BUY' | 'SELL';
export type CostMethod = 'average' | 'fifo';
export type Confidence = 'low' | 'medium' | 'high';
export type Severity = 'error' | 'warning';

/** A validated trade row. `row` is the 1-based spreadsheet row (header = row 1). */
export interface Trade {
  row: number;
  date: string; // YYYY-MM-DD, calendar date, no timezone
  symbol: string;
  side: Side;
  quantity: number;
  price: number;
  fees: number;
  id: string | null;
  /** How many broker fills were combined into this trade (absent = 1). */
  fills?: number;
}

export interface Issue {
  severity: Severity;
  code: string;
  /** 1-based spreadsheet row (header = 1); null for file-level issues. */
  row: number | null;
  column: string | null;
  message: string;
}

/** Daily adjusted close + volume for one symbol. Dates strictly increasing. */
export interface PriceSeries {
  symbol: string;
  dates: readonly string[];
  close: readonly number[];
  volume: readonly number[];
}

export interface PriceBar {
  date: string;
  close: number;
}

export interface Progress {
  stage: string;
  fraction: number; // 0..1
}

/** Cooperative control for long computations (used by the Web Worker). */
export interface RunControl {
  onProgress?: (p: Progress) => void;
  isCancelled?: () => boolean;
  /** Absolute deadline in ms (same clock as `now`). */
  deadline?: number;
  now?: () => number;
}

export class CancelledError extends Error {
  constructor() {
    super('Analysis cancelled');
    this.name = 'CancelledError';
  }
}

export class BudgetExceededError extends Error {
  constructor(message = 'Analysis exceeded its time budget') {
    super(message);
    this.name = 'BudgetExceededError';
  }
}
