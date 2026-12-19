import { useRef, useState } from 'react';
import { metricsCsv, type AnalysisResult } from '../core/analyze';
import type { BiasId } from '../core/result';
import type { CostMethod, Progress } from '../core/types';
import { BIAS_ORDER, BiasPanel, BiasTabs } from '../components/BiasDetail';
import { DISCLAIMER } from '../components/Layout';
import { ProgressPanel } from '../components/ProgressPanel';
import { Scorecard } from '../components/Scorecard';
import { Badge, Button, Card } from '../components/ui';
import { downloadText } from '../lib/download';

interface Props {
  result: AnalysisResult;
  sourceName: string;
  isSample: boolean;
  priceSource: string;
  running: boolean;
  progress: Progress | null;
  error: string | null;
  onMethod: (m: CostMethod) => void;
  onCancel: () => void;
  onReview: () => void;
  onNew: () => void;
}

export function ResultsPage(p: Props) {
  const { result } = p;
  const [tab, setTab] = useState<BiasId>('disposition');
  const detailRef = useRef<HTMLDivElement>(null);

  function open(id: BiasId) {
    setTab(id);
    detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => document.getElementById(`tab-${id}`)?.focus(), 50);
  }

  function exportCsv() {
    const stamp = `${result.summary.start}_${result.summary.end}_${result.method}`;
    downloadText(`bias-metrics_${stamp}.csv`, metricsCsv(result));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold" data-testid="results-title">
            Your bias scorecard
          </h1>
          <p className="mt-1 text-sm break-words text-slate-600 dark:text-slate-400">
            {p.sourceName} · {result.summary.trades.toLocaleString('en-IN')} trades · {result.summary.symbols} symbols ·{' '}
            {result.summary.start} → {result.summary.end} · {result.method === 'fifo' ? 'FIFO' : 'average'} cost
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {p.isSample && <Badge tone="info">Synthetic sample investor</Badge>}
            {p.priceSource === 'synthetic' && <Badge tone="mid">Synthetic demo prices</Badge>}
          </div>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <Button variant="secondary" onClick={exportCsv} data-testid="export-csv">
            Download metrics CSV
          </Button>
          <Button variant="secondary" onClick={() => window.print()} data-testid="print">
            Print report
          </Button>
        </div>
      </div>

      <div className="no-print flex flex-wrap items-center gap-3 text-sm">
        <span className="font-semibold" id="cost-label">
          Cost basis:
        </span>
        <div
          role="group"
          aria-labelledby="cost-label"
          className="inline-flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700"
        >
          {(['average', 'fifo'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={result.method === m}
              disabled={p.running}
              onClick={() => result.method !== m && p.onMethod(m)}
              data-testid={`method-${m}`}
              className={`min-h-11 rounded-md px-3 font-semibold ${result.method === m ? 'bg-teal-700 text-white dark:bg-teal-600' : 'text-slate-700 dark:text-slate-300'}`}
            >
              {m === 'fifo' ? 'FIFO' : 'Average'}
            </button>
          ))}
        </div>
        <button type="button" onClick={p.onReview} className="min-h-11 text-teal-800 underline dark:text-teal-300">
          Validation report
        </button>
        <button type="button" onClick={p.onNew} className="min-h-11 text-teal-800 underline dark:text-teal-300">
          Analyze another file
        </button>
      </div>

      {p.running && <ProgressPanel progress={p.progress} onCancel={p.onCancel} />}
      {p.error && (
        <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-300">
          {p.error}
        </p>
      )}

      {result.warnings.length > 0 && (
        <section
          aria-label="Data warnings"
          className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          <h2 className="font-semibold">Data notes</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {result.warnings.map((w) => (
              <li key={w.code}>{w.message}</li>
            ))}
          </ul>
        </section>
      )}

      <Scorecard biases={result.biases} onOpen={open} />

      <div ref={detailRef} className="scroll-mt-4">
        <Card className="no-print">
          <BiasTabs biases={result.biases} selected={tab} onSelect={setTab} />
        </Card>
      </div>

      {/* Printable report: every bias in full, hidden on screen. */}
      <div className="hidden print:block">
        {BIAS_ORDER.map((id) => (
          <section key={id} className="print-break pt-4">
            <h2 className="mb-2 text-xl font-bold">{result.biases[id].name}</h2>
            <p className="mb-2 font-semibold">
              Score: {result.biases[id].score ?? 'insufficient data'} · {result.biases[id].headline}
            </p>
            <BiasPanel biases={result.biases} id={id} />
          </section>
        ))}
        <p className="mt-6 text-sm font-semibold">{DISCLAIMER}</p>
      </div>
    </div>
  );
}
