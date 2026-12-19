import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AnalysisResult } from '../core/analyze';
import type { BiasId, BiasResult, Driver } from '../core/result';
import { inr, num, pct, pValue } from '../lib/format';
import { BarChart, LineChart } from './charts';

type Biases = AnalysisResult['biases'];
export const BIAS_ORDER: readonly BiasId[] = ['disposition', 'overconfidence', 'attention', 'anchoring', 'holding'];
export const SHORT_NAMES: Record<BiasId, string> = {
  disposition: 'Disposition',
  overconfidence: 'Overtrading',
  attention: 'Attention',
  anchoring: 'Anchoring',
  holding: 'Holding period',
};

function Stats({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-950">
          <dt className="text-xs text-slate-600 dark:text-slate-400">{k}</dt>
          <dd className="font-semibold break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Chart({ biases, id }: { biases: Biases; id: BiasId }): ReactNode {
  switch (id) {
    case 'disposition': {
      const d = biases.disposition.details;
      return (
        <>
          <BarChart
            title="Share of available gains vs losses realized on sale days"
            bars={[
              { label: 'PGR (gains realized)', value: d.pgr ?? 0, display: pct(d.pgr), tone: 'a' },
              { label: 'PLR (losses realized)', value: d.plr ?? 0, display: pct(d.plr), tone: 'b' },
            ]}
          />
          <Stats
            items={[
              ['Sale days', String(d.saleDays)],
              ['Realized gains / losses', `${d.rg} / ${d.rl}`],
              ['Paper gains / losses', `${d.pg} / ${d.pl}`],
              ['DE = PGR − PLR', num(d.de, 3)],
              ['z', num(d.test?.z ?? null, 2)],
              ['p-value', pValue(d.test?.p)],
              [
                'Excluded paper positions',
                `${d.excludedPaper}${d.excludedSymbols.length ? ` (${d.excludedSymbols.slice(0, 5).join(', ')}${d.excludedSymbols.length > 5 ? '…' : ''})` : ''}`,
              ],
            ]}
          />
        </>
      );
    }
    case 'overconfidence': {
      const d = biases.overconfidence.details;
      return (
        <>
          {d.equity.length > 1 && (
            <LineChart
              title="Cumulative return: your trading vs alternatives"
              dates={d.equity.map((p) => p.date)}
              lines={[
                { label: 'Your portfolio (after fees)', tone: 'a', values: d.equity.map((p) => p.net) },
                { label: 'Buy-and-hold start portfolio', tone: 'b', values: d.equity.map((p) => p.buyHold) },
                { label: 'NIFTY 50', tone: 'c', values: d.equity.map((p) => p.nifty) },
              ]}
              format={(v) => pct(v, 0)}
            />
          )}
          <Stats
            items={[
              ['Period', `${d.start} → ${d.end} (${d.periodDays} days)`],
              ['Annual turnover', pct(d.turnoverAnnual, 0)],
              ['Your return (annualized)', pct(d.netReturnAnnual)],
              ['Buy-and-hold (annualized)', pct(d.buyHoldReturnAnnual)],
              ['NIFTY 50 (annualized)', pct(d.niftyReturnAnnual)],
              ['Fees paid', inr(d.totalFees)],
              ['Return lost to fees', pct(d.feeDrag, 2)],
              ['Fees per year / avg capital', pct(d.feesPctOfCapitalAnnual, 2)],
              ['Average portfolio value', inr(d.averagePortfolioValue)],
            ]}
          />
          {d.markedAtTradePrice.length > 0 && (
            <p className="text-sm text-amber-900 dark:text-amber-200">
              Valued at last trade price (no market data): {d.markedAtTradePrice.join(', ')}.
            </p>
          )}
        </>
      );
    }
    case 'attention': {
      const d = biases.attention.details;
      return (
        <>
          <BarChart
            title="Buys made the day after an attention event"
            max={1}
            bars={[
              { label: 'Your buys', value: d.share ?? 0, display: pct(d.share), tone: 'b' },
              { label: 'Base rate (same stocks)', value: d.baseRate ?? 0, display: pct(d.baseRate), tone: 'a' },
              { label: 'Top-decile rule alone', value: d.nominalRate, display: pct(d.nominalRate, 0), tone: 'muted' },
            ]}
          />
          <Stats
            items={[
              ['Eligible buy days', String(d.eligible)],
              ['Attention buys', String(d.flagged)],
              ['…after a big move', String(d.flaggedByReturn)],
              ['…after a volume spike', String(d.flaggedByVolume)],
              ['One-sided p-value', pValue(d.oneSidedP)],
              ['Excluded (no history)', String(d.excluded)],
            ]}
          />
        </>
      );
    }
    case 'anchoring': {
      const d = biases.anchoring.details;
      return (
        <>
          <BarChart
            title={`Trade prices at round numbers (prices ≥ ₹100, n = ${d.eligibleTrades})`}
            max={Math.max(0.05, ...d.round.map((r) => Math.max(r.share, r.expected)))}
            bars={d.round.flatMap((r) => [
              { label: `×${r.multiple} yours`, value: r.share, display: pct(r.share), tone: 'b' as const },
              { label: `×${r.multiple} expected`, value: r.expected, display: pct(r.expected), tone: 'muted' as const },
            ])}
          />
          <BarChart
            title="Sold within ±2% of cost"
            max={1}
            bars={[
              {
                label: 'Were underwater',
                value: d.breakEvenShare ?? 0,
                display: `${pct(d.breakEvenShare)} of ${d.underwaterSales}`,
                tone: 'b',
              },
              {
                label: 'Never underwater',
                value: d.otherBreakEvenShare ?? 0,
                display: `${pct(d.otherBreakEvenShare)} of ${d.otherSales}`,
                tone: 'a',
              },
            ]}
          />
          <Stats
            items={[
              ['Price grid used', d.granularity === 1 ? '₹1' : `₹${d.granularity}`],
              ['Round-number p-value', pValue(d.roundP)],
              ['Break-even p-value', pValue(d.breakEvenTest?.p)],
              ['Round-number part score', d.roundScore === null ? '—' : String(d.roundScore)],
              ['Break-even part score', d.breakEvenScore === null ? '—' : String(d.breakEvenScore)],
            ]}
          />
        </>
      );
    }
    case 'holding': {
      const d = biases.holding.details;
      return (
        <>
          <BarChart
            title="Median calendar days held per completed round trip"
            unit="days"
            bars={[
              {
                label: `Losers (n=${d.losers})`,
                value: d.medianLossDays ?? 0,
                display: d.medianLossDays === null ? '—' : `${d.medianLossDays} d`,
                tone: 'b',
              },
              {
                label: `Winners (n=${d.winners})`,
                value: d.medianWinDays ?? 0,
                display: d.medianWinDays === null ? '—' : `${d.medianWinDays} d`,
                tone: 'a',
              },
            ]}
          />
          <Stats
            items={[
              ['Loss / win ratio', num(d.ratio, 2)],
              ['Break-even trips', String(d.breakEven)],
              ['Mann–Whitney p-value', pValue(d.test?.p)],
            ]}
          />
        </>
      );
    }
  }
}

const PAGE = 25;

function DriversTable({ drivers }: { drivers: readonly Driver[] }) {
  const [n, setN] = useState(PAGE);
  if (drivers.length === 0)
    return <p className="text-sm text-slate-600 dark:text-slate-400">No individual trades stood out for this measure.</p>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <caption className="sr-only">Trades that drove this measurement</caption>
          <thead className="border-b border-slate-200 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">
            <tr>
              <th scope="col" className="py-2 pr-3">
                Row
              </th>
              <th scope="col" className="py-2 pr-3">
                Date
              </th>
              <th scope="col" className="py-2 pr-3">
                Symbol
              </th>
              <th scope="col" className="py-2 pr-3">
                Side
              </th>
              <th scope="col" className="py-2">
                Why it counts
              </th>
            </tr>
          </thead>
          <tbody>
            {drivers.slice(0, n).map((d, i) => (
              <tr key={`${d.row}-${i}`} className="border-b border-slate-100 dark:border-slate-800">
                <td className="py-1.5 pr-3 font-mono">{d.row}</td>
                <td className="py-1.5 pr-3 whitespace-nowrap">{d.date}</td>
                <td className="py-1.5 pr-3 font-semibold">{d.symbol}</td>
                <td className="py-1.5 pr-3">{d.side}</td>
                <td className="py-1.5">{d.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {drivers.length > n && (
        <button
          type="button"
          className="mt-2 min-h-11 text-sm font-medium text-teal-800 underline dark:text-teal-300"
          onClick={() => setN((x) => x + PAGE * 4)}
        >
          Show more ({drivers.length - n} left)
        </button>
      )}
    </div>
  );
}

/** Full detail for one bias: chart, method (formulas + score mapping), driving trades. */
export function BiasPanel({ biases, id }: { biases: Biases; id: BiasId }) {
  const b = biases[id] as BiasResult<unknown>;
  return (
    <div className="space-y-5">
      <p className="text-base">{b.explanation}</p>
      <Chart biases={biases} id={id} />
      <section aria-label="Method">
        <h3 className="mb-2 text-sm font-semibold">Method</h3>
        <ol className="list-decimal space-y-1 pl-7 font-mono text-[13px] leading-relaxed">
          {b.formula.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ol>
        <p className="mt-2 text-sm">
          <span className="font-semibold">Score: </span>
          {b.scoreMapping}
        </p>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Confidence reflects sample size: {b.confidence ?? 'not rated (insufficient data)'}.
        </p>
      </section>
      <section aria-label="Trades behind this result">
        <h3 className="mb-2 text-sm font-semibold">Trades behind this result</h3>
        <DriversTable drivers={b.drivers} />
      </section>
    </div>
  );
}

export function BiasTabs({ biases, selected, onSelect }: { biases: Biases; selected: BiasId; onSelect: (id: BiasId) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(e: KeyboardEvent, i: number) {
    const last = BIAS_ORDER.length - 1;
    let next = -1;
    if (e.key === 'ArrowRight') next = i === last ? 0 : i + 1;
    else if (e.key === 'ArrowLeft') next = i === 0 ? last : i - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next < 0) return;
    e.preventDefault();
    const id = BIAS_ORDER[next] as BiasId;
    onSelect(id);
    refs.current[next]?.focus();
  }
  return (
    <div>
      <div
        role="tablist"
        aria-label="Bias details"
        className="no-print flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800"
      >
        {BIAS_ORDER.map((id, i) => (
          <button
            key={id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            id={`tab-${id}`}
            aria-selected={selected === id}
            aria-controls={`panel-${id}`}
            tabIndex={selected === id ? 0 : -1}
            onClick={() => onSelect(id)}
            onKeyDown={(e) => onKey(e, i)}
            className={`min-h-11 shrink-0 border-b-2 px-3 text-sm font-semibold whitespace-nowrap ${
              selected === id
                ? 'border-teal-700 text-teal-800 dark:border-teal-400 dark:text-teal-300'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            {SHORT_NAMES[id]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${selected}`} aria-labelledby={`tab-${selected}`} tabIndex={0} className="no-print pt-5">
        <h2 className="mb-3 text-lg font-bold">{biases[selected].name}</h2>
        <BiasPanel biases={biases} id={selected} />
      </div>
    </div>
  );
}
