import { BudgetExceededError, CancelledError, type Confidence, type RunControl, type Side } from './types';

export type BiasId = 'disposition' | 'overconfidence' | 'attention' | 'anchoring' | 'holding';

/** A trade that contributed to a bias measurement (shown in the detail tab). */
export interface Driver {
  row: number;
  date: string;
  symbol: string;
  side: Side;
  note: string;
}

export interface BiasResult<D> {
  id: BiasId;
  name: string;
  status: 'ok' | 'insufficient';
  /** 0 (no sign of the bias) … 100 (strong); null when insufficient. */
  score: number | null;
  confidence: Confidence | null;
  headline: string;
  explanation: string;
  formula: string[];
  scoreMapping: string;
  details: D;
  drivers: Driver[];
}

export const MAX_DRIVERS = 200;

export function round(x: number, dp = 4): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

export function pct(x: number, dp = 1): string {
  return `${(x * 100).toFixed(dp)}%`;
}

export function fmtP(p: number): string {
  return p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`;
}

export function scoreFrom(fraction: number): number {
  const f = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
  return Math.round(f * 100);
}

/** Cooperative cancellation / time-budget check, called periodically from loops. */
export function makeTicker(ctl: RunControl | undefined): (stage: string, fraction: number) => void {
  let calls = 0;
  const now = ctl?.now ?? (() => Date.now());
  return (stage, fraction) => {
    calls++;
    if (ctl?.isCancelled?.()) throw new CancelledError();
    if (ctl?.deadline !== undefined && now() > ctl.deadline) throw new BudgetExceededError();
    if (ctl?.onProgress && calls % 64 === 1) ctl.onProgress({ stage, fraction });
  };
}
