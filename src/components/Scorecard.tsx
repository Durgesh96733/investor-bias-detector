import type { AnalysisResult } from '../core/analyze';
import type { BiasId, BiasResult } from '../core/result';
import { scoreBand } from '../lib/format';
import { BIAS_ORDER } from './BiasDetail';
import { ScoreMeter } from './charts';
import { Badge } from './ui';

export function Scorecard({ biases, onOpen }: { biases: AnalysisResult['biases']; onOpen: (id: BiasId) => void }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Bias scorecard">
      {BIAS_ORDER.map((id) => {
        const b = biases[id] as BiasResult<unknown>;
        const band = scoreBand(b.score);
        return (
          <li
            key={id}
            className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
            data-testid={`score-${id}`}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold">{b.name}</h3>
              <span
                className="text-2xl font-extrabold tabular-nums"
                aria-label={b.score === null ? 'No score' : `Score ${b.score} out of 100`}
              >
                {b.score ?? '—'}
              </span>
            </div>
            <div className="mt-2">
              <ScoreMeter score={b.score} label={`${b.name} score`} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone={band.tone}>{b.status === 'insufficient' ? 'Insufficient data' : band.label}</Badge>
              {b.confidence && <Badge tone="none">{`${b.confidence} confidence`}</Badge>}
            </div>
            <p className="mt-2 text-sm font-medium">{b.headline}</p>
            <p className="mt-1 flex-1 text-sm text-slate-700 dark:text-slate-300">{b.explanation}</p>
            <button
              type="button"
              onClick={() => onOpen(id)}
              className="no-print mt-3 min-h-11 self-start text-sm font-semibold text-teal-800 underline-offset-4 hover:underline dark:text-teal-300"
              aria-label={`See details and method for ${b.name}`}
            >
              Details &amp; method →
            </button>
          </li>
        );
      })}
    </ul>
  );
}
