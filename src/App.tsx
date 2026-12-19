import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisResult } from './core/analyze';
import { todayLocal } from './core/dates';
import type { Profile } from './core/sampleGen';
import type { CostMethod, Progress } from './core/types';
import { Layout } from './components/Layout';
import { AnalysisClient, JobBusy, JobCancelled } from './lib/analysisClient';
import { useHashRoute, useTheme } from './lib/hooks';
import { SAMPLES, fetchSample } from './lib/samples';
import { ReviewPage } from './pages/ReviewPage';
import { ResultsPage } from './pages/ResultsPage';
import { UploadPage } from './pages/UploadPage';
import type { ValidationReport } from './workers/protocol';

interface Source {
  kind: 'file' | 'sample';
  name: string;
  tradesText: string;
}

type Phase = 'idle' | 'validating' | 'running';

export function App() {
  const [theme, toggleTheme] = useTheme();
  const [route, go] = useHashRoute();
  const client = useRef<AnalysisClient | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [prices, setPrices] = useState<{ text: string; name: string } | null>(null);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [method, setMethod] = useState<CostMethod>('average');
  const [dropDuplicates, setDropDuplicates] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = phase !== 'idle';
  const busyRef = useRef(false);

  useEffect(() => {
    client.current = new AnalysisClient();
    return () => client.current?.dispose();
  }, []);

  // Data lives only in memory: after a refresh or a deep link, fall back to a valid step.
  useEffect(() => {
    if (route === 'review' && !report) go('upload', true);
    if (route === 'results' && !result) go(report ? 'review' : 'upload', true);
  }, [route, report, result, go]);

  const begin = (p: Phase): boolean => {
    if (busyRef.current) return false; // double-click / run-while-running guard
    busyRef.current = true;
    setPhase(p);
    setError(null);
    setProgress(null);
    return true;
  };
  const end = () => {
    busyRef.current = false;
    setPhase('idle');
  };
  const message = (e: unknown) =>
    e instanceof JobCancelled
      ? 'Analysis cancelled.'
      : e instanceof JobBusy
        ? null
        : e instanceof Error
          ? e.message
          : 'Something went wrong.';

  const runAnalysis = useCallback(
    async (src: Source, m: CostMethod, drop: boolean): Promise<boolean> => {
      const c = client.current;
      if (!c) return false;
      try {
        const out = await c.analyze(
          { tradesText: src.tradesText, pricesText: prices?.text ?? null, today: todayLocal() },
          { method: m, dropDuplicates: drop },
          setProgress,
        );
        setResult(out.result);
        setReport(out.report);
        return true;
      } catch (e) {
        const msg = message(e);
        if (msg) setError(msg);
        return false;
      }
    },
    [prices],
  );

  async function validate(src: Source): Promise<ValidationReport | null> {
    const c = client.current;
    if (!c) return null;
    try {
      return await c.validate({ tradesText: src.tradesText, pricesText: prices?.text ?? null, today: todayLocal() });
    } catch (e) {
      const msg = message(e);
      if (msg) setError(msg);
      return null;
    }
  }

  async function onTrades(text: string, name: string) {
    if (!begin('validating')) return;
    const src: Source = { kind: 'file', name, tradesText: text };
    setSource(src);
    setResult(null);
    setDropDuplicates(false);
    const r = await validate(src);
    end();
    if (r) {
      setReport(r);
      go('review');
    }
  }

  async function onSample(id: Profile) {
    if (!begin('running')) return;
    setProgress({ stage: 'Loading sample', fraction: 0 });
    try {
      const text = await fetchSample(id);
      const label = SAMPLES.find((s) => s.id === id)?.label ?? id;
      const src: Source = { kind: 'sample', name: `Sample: ${label}`, tradesText: text };
      setSource(src);
      setPrices(null);
      setDropDuplicates(false);
      const ok = await runAnalysis(src, method, false);
      end();
      if (ok) go('results');
    } catch (e) {
      end();
      setError(message(e));
    }
  }

  async function onRun() {
    if (!source || !begin('running')) return;
    const ok = await runAnalysis(source, method, dropDuplicates);
    end();
    if (ok) go('results');
  }

  async function onRerun(m: CostMethod) {
    if (!source || !begin('running')) return;
    setMethod(m);
    await runAnalysis(source, m, dropDuplicates);
    end();
  }

  function onCancel() {
    client.current?.cancel();
  }

  function home() {
    if (busy) client.current?.cancel();
    setError(null);
    go('upload');
  }

  return (
    <Layout theme={theme} onToggleTheme={toggleTheme} onHome={home}>
      {route === 'upload' && (
        <>
          <UploadPage
            busy={busy}
            error={error}
            onTrades={(t, n) => void onTrades(t, n)}
            onPrices={(text, name) => setPrices({ text, name })}
            pricesName={prices?.name ?? null}
            onClearPrices={() => setPrices(null)}
            onSample={(id) => void onSample(id)}
          />
          {busy && (
            <div className="fixed inset-x-0 bottom-0 z-40 p-4 sm:mx-auto sm:max-w-xl" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-slate-100 dark:text-slate-900">
                <span>
                  {phase === 'validating' ? 'Validating…' : (progress?.stage ?? 'Working…')}{' '}
                  {progress ? `${Math.round(progress.fraction * 100)}%` : ''}
                </span>
                <button type="button" onClick={onCancel} className="min-h-11 rounded-lg px-3 font-semibold underline" data-testid="cancel">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {route === 'review' && report && source && (
        <ReviewPage
          report={report}
          sourceName={source.name}
          method={method}
          dropDuplicates={dropDuplicates}
          running={busy}
          progress={progress}
          error={error}
          onMethod={setMethod}
          onDropDuplicates={setDropDuplicates}
          onRun={() => void onRun()}
          onCancel={onCancel}
          onBack={home}
        />
      )}
      {route === 'results' && result && source && (
        <ResultsPage
          result={result}
          sourceName={source.name}
          isSample={source.kind === 'sample'}
          priceSource={report?.priceSource ?? 'none'}
          running={busy}
          progress={progress}
          error={error}
          onMethod={(m) => void onRerun(m)}
          onCancel={onCancel}
          onReview={() => go('review')}
          onNew={home}
        />
      )}
    </Layout>
  );
}
