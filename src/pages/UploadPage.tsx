import { useState } from 'react';
import type { Profile } from '../core/sampleGen';
import { Uploader } from '../components/Uploader';
import { Button, Card } from '../components/ui';
import { SAMPLES } from '../lib/samples';

interface Props {
  busy: boolean;
  error: string | null;
  onTrades: (text: string, name: string) => void;
  onPrices: (text: string, name: string) => void;
  pricesName: string | null;
  onClearPrices: () => void;
  onSample: (id: Profile) => void;
}

export function UploadPage({ busy, error, onTrades, onPrices, pricesName, onClearPrices, onSample }: Props) {
  const [showPrices, setShowPrices] = useState(pricesName !== null);
  return (
    <div className="space-y-8">
      <section className="text-center" aria-labelledby="hero">
        <h1 id="hero" className="text-3xl font-extrabold tracking-tight sm:text-4xl">
          Which biases show up in your trades?
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-slate-700 dark:text-slate-300">
          Upload your NSE trade history and get a scorecard for five well-studied behavioral-finance biases, with plain-language
          explanations, charts and the exact formula behind every number.
        </p>
        <div className="mt-6 flex flex-col items-center gap-2">
          <Button onClick={() => onSample('disposition')} disabled={busy} className="px-6 text-base" data-testid="try-sample">
            Try with sample data
          </Button>
          <p className="text-xs text-slate-600 dark:text-slate-400">One click, full results — a synthetic investor, no upload needed.</p>
        </div>
      </section>

      <p
        className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        role="note"
      >
        <span className="font-semibold">Private by design:</span> your file is read and analyzed only in this browser tab. Nothing is
        uploaded, stored, or tracked — no cookies, no analytics.
      </p>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200"
        >
          {error}
        </p>
      )}

      <Card aria-labelledby="upload-title">
        <h2 id="upload-title" className="mb-3 text-lg font-bold">
          Analyze your own trades
        </h2>
        <Uploader
          label="Choose trades file"
          hint="Zerodha tradebook, Groww order history, or your own CSV. CSV or Excel (.xlsx), max 5 MB and 50,000 rows."
          kind="csv-or-xlsx"
          disabled={busy}
          testId="trades-input"
          onFile={onTrades}
        />
        <div className="mt-4">
          {!showPrices ? (
            <button
              type="button"
              className="min-h-11 text-sm font-medium text-teal-800 underline dark:text-teal-300"
              onClick={() => setShowPrices(true)}
            >
              + Add prices for symbols without built-in prices (optional)
            </button>
          ) : (
            <div>
              <h3 className="mb-2 text-sm font-semibold">Optional prices file</h3>
              {pricesName ? (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  Using <span className="font-semibold break-all">{pricesName}</span>
                  <button type="button" onClick={onClearPrices} className="min-h-11 text-teal-800 underline dark:text-teal-300">
                    Remove
                  </button>
                </p>
              ) : (
                <Uploader
                  compact
                  label="Choose prices CSV"
                  hint="Columns: date, symbol, close, volume. Use split-adjusted closes. Max 5 MB, 200,000 rows."
                  disabled={busy}
                  testId="prices-input"
                  onFile={onPrices}
                />
              )}
            </div>
          )}
        </div>
        <details className="mt-4 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Where to find your broker file</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
            <li>
              <span className="font-semibold">Zerodha:</span> Console → Reports → Tradebook, segment Equity, then download as CSV or XLSX.
              One download covers up to 365 days.
            </li>
            <li>
              <span className="font-semibold">Groww:</span> Profile → Reports → Stocks order history. If the file asks for a password, save
              a copy without one first.
            </li>
            <li>Upload the file as downloaded. Cancelled orders and F&amp;O trades are skipped.</li>
            <li>These files do not list charges, so fees count as 0.</li>
          </ul>
        </details>
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Using your own CSV</summary>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-950">
            {'date,symbol,side,quantity,price,fees\n2024-01-15,RELIANCE,BUY,10,2710.50,20\n2024-03-02,RELIANCE.NS,SELL,10,2895,22.4'}
          </pre>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
            <li>Dates must be YYYY-MM-DD. Symbols are upper-cased and “.NS”/“.BO” is removed.</li>
            <li>Comma, semicolon or tab separated; UTF-8 (with or without BOM).</li>
            <li>A SELL larger than your holding is rejected — short selling is not supported.</li>
          </ul>
        </details>
      </Card>

      <section aria-labelledby="samples-title">
        <h2 id="samples-title" className="mb-3 text-lg font-bold">
          Sample investors
        </h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {SAMPLES.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSample(s.id)}
                data-testid={`sample-${s.id}`}
                className="h-full w-full rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-teal-600 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="block font-semibold">{s.label}</span>
                <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">{s.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="how-title">
        <h2 id="how-title" className="mb-3 text-lg font-bold">
          How it works
        </h2>
        <ol className="grid gap-3 sm:grid-cols-3">
          {[
            ['1. Validate', 'Every row is checked (dates, symbols, prices, fees, no short selling). Errors name the exact row and column.'],
            [
              '2. Measure',
              'Your trades are replayed day by day against split-adjusted NSE closes — only prices on or before each day are used.',
            ],
            [
              '3. Explain',
              'Each bias gets a 0–100 score, a confidence level from sample size, a chart, the formula, and the trades that drove it.',
            ],
          ].map(([t, d]) => (
            <li key={t} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{d}</p>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">
          Measured: disposition effect (Odean 1998), overtrading vs buy-and-hold and NIFTY 50, attention-driven buying, anchoring on round
          numbers and break-even, and holding losers longer than winners.
        </p>
      </section>
    </div>
  );
}
