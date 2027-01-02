import { useState } from 'react';
import { BROKER_LABELS } from '../core/brokers';
import type { Issue } from '../core/types';
import type { ValidationReport as Report } from '../workers/protocol';
import { Badge, Card } from './ui';

const INITIAL_SHOWN = 50;

function IssueList({ title, issues, tone }: { title: string; issues: readonly Issue[]; tone: 'error' | 'warning' }) {
  const [all, setAll] = useState(false);
  if (issues.length === 0) return null;
  const shown = all ? issues : issues.slice(0, INITIAL_SHOWN);
  const color = tone === 'error' ? 'text-rose-800 dark:text-rose-300' : 'text-amber-900 dark:text-amber-200';
  return (
    <div className="mt-4">
      <h3 className={`text-sm font-semibold ${color}`}>
        {title} ({issues.length.toLocaleString('en-IN')})
      </h3>
      <ul
        className="mt-2 max-h-80 space-y-1 overflow-auto rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-950"
        data-testid={`${tone}-list`}
      >
        {shown.map((i, k) => (
          <li key={`${i.code}-${i.row ?? 'f'}-${k}`} className="break-words">
            {i.message}
          </li>
        ))}
      </ul>
      {issues.length > INITIAL_SHOWN && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-2 min-h-11 text-sm font-medium text-teal-800 underline dark:text-teal-300"
        >
          {all ? 'Show fewer' : `Show all ${issues.length.toLocaleString('en-IN')}`}
        </button>
      )}
    </div>
  );
}

export function ValidationReport({ report, sourceName }: { report: Report; sourceName: string }) {
  const errors = report.issues.filter((i) => i.severity === 'error');
  const warnings = report.issues.filter((i) => i.severity === 'warning');
  const rejected = report.totalRows - report.acceptedRows - report.skippedRows;
  return (
    <Card aria-labelledby="vr-title">
      <h2 id="vr-title" className="text-lg font-bold">
        Validation report
      </h2>
      <p className="mt-1 text-sm break-words text-slate-600 dark:text-slate-400">{sourceName}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Rows in file', report.totalRows.toLocaleString('en-IN')],
          ['Accepted', report.acceptedRows.toLocaleString('en-IN')],
          ['Rejected', Math.max(0, rejected).toLocaleString('en-IN')],
          ...(report.skippedRows > 0 ? [['Skipped', report.skippedRows.toLocaleString('en-IN')]] : []),
          ['Symbols', report.symbols.length.toLocaleString('en-IN')],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
            <dt className="text-xs text-slate-600 dark:text-slate-400">{k}</dt>
            <dd className="text-xl font-bold" data-testid={`stat-${String(k).toLowerCase().split(' ').join('-')}`}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        {report.broker && <Badge tone="info">{BROKER_LABELS[report.broker]}</Badge>}
        {report.dateRange && <Badge tone="info">{`Trades ${report.dateRange.start} → ${report.dateRange.end}`}</Badge>}
        {report.priceRange && <Badge tone="none">{`Bundled prices ${report.priceRange.start} → ${report.priceRange.end}`}</Badge>}
        {report.priceSource === 'synthetic' && <Badge tone="mid">Synthetic demo prices</Badge>}
        {report.symbolsWithoutPrices.length > 0 && (
          <Badge tone="mid">{`${report.symbolsWithoutPrices.length} symbol(s) without price data`}</Badge>
        )}
      </div>
      {errors.length === 0 && warnings.length === 0 && (
        <p className="mt-4 text-sm font-medium text-emerald-800 dark:text-emerald-300" role="status">
          No problems found.
        </p>
      )}
      <IssueList title="Errors — these rows were rejected" issues={errors} tone="error" />
      <IssueList title="Warnings" issues={warnings} tone="warning" />
    </Card>
  );
}
