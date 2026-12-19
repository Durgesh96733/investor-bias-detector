import type { AnalysisResult } from '../core/analyze';
import type { CostMethod, Progress } from '../core/types';
import {
  ANALYSIS_BUDGET_MS,
  workerResponseSchema,
  type RunInput,
  type ValidationReport,
  type WorkerRequest,
  type WorkerResponse,
} from '../workers/protocol';

export class JobCancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'JobCancelled';
  }
}
export class JobBusy extends Error {
  constructor() {
    super('Another job is already running');
    this.name = 'JobBusy';
  }
}

interface Pending {
  id: number;
  resolve: (r: WorkerResponse) => void;
  reject: (e: Error) => void;
  onProgress?: (p: Progress) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Grace period after the in-worker budget before the worker is force-terminated. */
const HARD_KILL_GRACE_MS = 5_000;

/**
 * Owns one Web Worker and runs one job at a time. Cancel terminates the worker
 * (a busy worker cannot read messages) and starts a fresh one on the next job.
 */
export class AnalysisClient {
  private worker: Worker | null = null;
  private pending: Pending | null = null;
  private nextId = 1;

  get busy(): boolean {
    return this.pending !== null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('../workers/analysis.worker.ts', import.meta.url), { type: 'module', name: 'analysis' });
    w.onmessage = (e: MessageEvent<unknown>) => {
      const r = workerResponseSchema.safeParse(e.data);
      if (r.success) this.onMessage(e.data as WorkerResponse);
      else this.fail(new Error('The analysis worker sent an unexpected reply.'));
    };
    w.onerror = () => this.fail(new Error('The analysis worker crashed.'));
    this.worker = w;
    return w;
  }

  private onMessage(m: WorkerResponse): void {
    const p = this.pending;
    if (!p || m.id !== p.id) return; // stale message from a cancelled job
    if (m.type === 'progress') {
      p.onProgress?.({ stage: m.stage, fraction: m.fraction });
      return;
    }
    clearTimeout(p.timer);
    this.pending = null;
    if (m.type === 'error') p.reject(new Error(m.message));
    else p.resolve(m);
  }

  private fail(err: Error): void {
    const p = this.pending;
    this.pending = null;
    this.worker?.terminate();
    this.worker = null;
    if (p) {
      clearTimeout(p.timer);
      p.reject(err);
    }
  }

  private send(req: WorkerRequest, timeoutMs: number, onProgress?: (p: Progress) => void): Promise<WorkerResponse> {
    if (this.pending) return Promise.reject(new JobBusy());
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('The analysis exceeded its time budget and was stopped.')), timeoutMs);
      this.pending = { id: req.id, resolve, reject, onProgress, timer };
      worker.postMessage(req);
    });
  }

  async validate(input: RunInput): Promise<ValidationReport> {
    const m = await this.send({ type: 'validate', id: this.nextId++, ...input }, ANALYSIS_BUDGET_MS + HARD_KILL_GRACE_MS);
    if (m.type !== 'validated') throw new Error('Unexpected worker response');
    return m.report;
  }

  async analyze(
    input: RunInput,
    opts: { method: CostMethod; dropDuplicates: boolean },
    onProgress?: (p: Progress) => void,
  ): Promise<{ result: AnalysisResult; report: ValidationReport }> {
    const m = await this.send(
      { type: 'analyze', id: this.nextId++, ...input, ...opts, budgetMs: ANALYSIS_BUDGET_MS },
      ANALYSIS_BUDGET_MS + HARD_KILL_GRACE_MS,
      onProgress,
    );
    if (m.type !== 'result') throw new Error('Unexpected worker response');
    return { result: m.result, report: m.report };
  }

  cancel(): void {
    if (this.pending) this.fail(new JobCancelled());
  }

  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }
}
