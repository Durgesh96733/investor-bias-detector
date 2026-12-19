import type { Progress } from '../core/types';
import { Button } from './ui';

export function ProgressPanel({ progress, onCancel }: { progress: Progress | null; onCancel: () => void }) {
  const pct = Math.round((progress?.fraction ?? 0) * 100);
  return (
    <div
      className="rounded-xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold">
          {progress?.stage ?? 'Starting…'} <span className="font-normal text-slate-600 dark:text-slate-400">({pct}%)</span>
        </p>
        <Button variant="secondary" onClick={onCancel} data-testid="cancel">
          Cancel
        </Button>
      </div>
      <progress className="mt-3 h-2 w-full accent-teal-700" max={100} value={pct} aria-label="Analysis progress" />
      <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
        Running in a background thread, so the page stays responsive. Hard limit: 30 seconds.
      </p>
    </div>
  );
}
