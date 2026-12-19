/// <reference lib="webworker" />
import { runPipeline, validateInput, type FetchText } from '../core/pipeline';
import { BudgetExceededError } from '../core/types';
import { workerRequestSchema, type WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const MAX_FETCH_CHARS = 5 * 1024 * 1024;

/** Same-origin only (CSP connect-src 'self'); paths are relative to the app base. */
const fetchText: FetchText = async (path) => {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}${path}`, { credentials: 'omit', cache: 'no-cache' });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > MAX_FETCH_CHARS ? null : text;
  } catch {
    return null;
  }
};

const post = (m: WorkerResponse) => self.postMessage(m);

self.onmessage = async (e: MessageEvent<unknown>) => {
  const parsed = workerRequestSchema.safeParse(e.data);
  if (!parsed.success) {
    const rawId = (e.data as { id?: unknown } | null)?.id;
    post({
      type: 'error',
      id: typeof rawId === 'number' ? rawId : 0,
      kind: 'error',
      message: 'Invalid request (file too large or malformed).',
    });
    return;
  }
  const req = parsed.data;
  try {
    if (req.type === 'validate') {
      const v = await validateInput(req, fetchText, false);
      post({ type: 'validated', id: req.id, report: v.report });
      return;
    }
    const deadline = performance.now() + req.budgetMs;
    const { result, report } = await runPipeline(req, fetchText, {
      deadline,
      now: () => performance.now(),
      onProgress: (p) => post({ type: 'progress', id: req.id, stage: p.stage, fraction: p.fraction }),
    });
    post({ type: 'result', id: req.id, result, report });
  } catch (err) {
    const budget = err instanceof BudgetExceededError;
    post({
      type: 'error',
      id: req.id,
      kind: budget ? 'budget' : 'error',
      message: budget
        ? 'The analysis took longer than its 30-second budget and was stopped. Try a smaller file.'
        : err instanceof Error
          ? err.message
          : 'Unexpected error during analysis.',
    });
  }
};
