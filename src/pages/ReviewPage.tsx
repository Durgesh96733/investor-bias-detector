import type { CostMethod, Progress } from '../core/types';
import { ProgressPanel } from '../components/ProgressPanel';
import { ValidationReport } from '../components/ValidationReport';
import { Button, Card } from '../components/ui';
import type { ValidationReport as Report } from '../workers/protocol';

interface Props {
  report: Report;
  sourceName: string;
  method: CostMethod;
  dropDuplicates: boolean;
  running: boolean;
  progress: Progress | null;
  error: string | null;
  onMethod: (m: CostMethod) => void;
  onDropDuplicates: (v: boolean) => void;
  onRun: () => void;
  onCancel: () => void;
  onBack: () => void;
}

function Radio({
  name,
  value,
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  hint: string;
  disabled: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg p-2 hover:bg-slate-50 dark:hover:bg-slate-800">
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        className="mt-1 h-4 w-4 accent-teal-700"
      />
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-slate-600 dark:text-slate-400">{hint}</span>
      </span>
    </label>
  );
}

export function ReviewPage(p: Props) {
  const dupRows = p.report.duplicateGroups.reduce((n, g) => n + g.length - 1, 0);
  return (
    <div className="space-y-5">
      <ValidationReport report={p.report} sourceName={p.sourceName} />
      <Card aria-labelledby="opts-title">
        <h2 id="opts-title" className="text-lg font-bold">
          Options
        </h2>
        <fieldset className="mt-3">
          <legend className="text-sm font-semibold">Cost basis</legend>
          <div className="mt-1 grid gap-1 sm:grid-cols-2">
            <Radio
              name="method"
              value="average"
              checked={p.method === 'average'}
              onChange={() => p.onMethod('average')}
              label="Average cost"
              hint="Common for Indian brokers' P&L views (default)."
              disabled={p.running}
            />
            <Radio
              name="method"
              value="fifo"
              checked={p.method === 'fifo'}
              onChange={() => p.onMethod('fifo')}
              label="FIFO"
              hint="Oldest shares are sold first (tax lots)."
              disabled={p.running}
            />
          </div>
        </fieldset>
        {p.report.duplicateGroups.length > 0 && (
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold">{`${dupRows} duplicate row(s) found`}</legend>
            <div className="mt-1 grid gap-1 sm:grid-cols-2">
              <Radio
                name="dups"
                value="keep"
                checked={!p.dropDuplicates}
                onChange={() => p.onDropDuplicates(false)}
                label="Keep them"
                hint="They were separate orders at the same price."
                disabled={p.running}
              />
              <Radio
                name="dups"
                value="drop"
                checked={p.dropDuplicates}
                onChange={() => p.onDropDuplicates(true)}
                label="Drop the copies"
                hint="Keep only the first of each identical group."
                disabled={p.running}
              />
            </div>
          </fieldset>
        )}
        <div className="mt-5 space-y-3">
          {p.error && (
            <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
              {p.error}
            </p>
          )}
          {p.running ? (
            <ProgressPanel progress={p.progress} onCancel={p.onCancel} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button onClick={p.onRun} disabled={!p.report.canRun || p.running} data-testid="run">
                Run analysis
              </Button>
              <Button variant="secondary" onClick={p.onBack}>
                Choose another file
              </Button>
            </div>
          )}
          {!p.report.canRun && (
            <p className="text-sm text-slate-700 dark:text-slate-300">
              No valid trades to analyze. Fix the errors above and upload the file again.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
