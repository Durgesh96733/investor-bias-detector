import { useId } from 'react';

/** Dependency-free SVG charts. Every chart has a title, a description and a data table for screen readers. */

export interface Bar {
  label: string;
  value: number;
  display: string;
  tone: 'a' | 'b' | 'muted';
}

const BAR_FILL = {
  a: 'fill-teal-600 dark:fill-teal-400',
  b: 'fill-rose-500 dark:fill-rose-400',
  muted: 'fill-slate-400 dark:fill-slate-500',
};

export function BarChart({ title, bars, max, unit }: { title: string; bars: readonly Bar[]; max?: number; unit?: string }) {
  const id = useId();
  const top = Math.max(max ?? 0, ...bars.map((b) => b.value), 1e-9);
  const rowH = 34;
  const labelW = 150;
  const W = 520;
  const H = bars.length * rowH + 8;
  return (
    <figure>
      <figcaption id={`${id}-t`} className="mb-2 text-sm font-semibold">
        {title}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-2xl" role="img" aria-labelledby={`${id}-t`}>
        {bars.map((b, i) => {
          const w = Math.max(0, (b.value / top) * (W - labelW - 80));
          const y = i * rowH + 4;
          return (
            <g key={b.label}>
              <text x={0} y={y + 19} className="fill-slate-700 text-[13px] dark:fill-slate-300">
                {b.label}
              </text>
              <rect x={labelW} y={y + 4} width={W - labelW - 80} height={22} rx={4} className="fill-slate-100 dark:fill-slate-800" />
              <rect x={labelW} y={y + 4} width={w} height={22} rx={4} className={BAR_FILL[b.tone]} />
              <text x={labelW + w + 6} y={y + 20} className="fill-slate-900 text-[13px] font-semibold dark:fill-slate-100">
                {b.display}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <tbody>
            {bars.map((b) => (
              <tr key={b.label}>
                <th scope="row">{b.label}</th>
                <td>
                  {b.display}
                  {unit ? ` ${unit}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

export interface Line {
  label: string;
  tone: 'a' | 'b' | 'c';
  values: (number | null)[];
}

const LINE_STROKE = { a: 'stroke-teal-600 dark:stroke-teal-400', b: 'stroke-amber-500', c: 'stroke-slate-500 dark:stroke-slate-400' };
const LINE_DASH = { a: undefined, b: '6 4', c: '2 4' };
const LEGEND_FILL = { a: 'bg-teal-600 dark:bg-teal-400', b: 'bg-amber-500', c: 'bg-slate-500' };

/** Cumulative-return line chart; x = index into `dates` (downsampled to ≤ 400 points). */
export function LineChart({
  title,
  dates,
  lines,
  format,
}: {
  title: string;
  dates: readonly string[];
  lines: readonly Line[];
  format: (v: number) => string;
}) {
  const id = useId();
  const n = dates.length;
  const step = Math.max(1, Math.ceil(n / 400));
  const idx: number[] = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  if (n > 0 && idx[idx.length - 1] !== n - 1) idx.push(n - 1);
  const all = lines.flatMap((l) =>
    idx.map((i) => l.values[i]).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)),
  );
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all, lo + 1e-9);
  const W = 560;
  const H = 240;
  const pad = { l: 56, r: 12, t: 10, b: 28 };
  const x = (k: number) => pad.l + (idx.length > 1 ? (k / (idx.length - 1)) * (W - pad.l - pad.r) : 0);
  const y = (v: number) => pad.t + ((hi - v) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks = [lo, (lo + hi) / 2, hi];
  const last = (l: Line) => {
    for (let i = n - 1; i >= 0; i--) {
      const v = l.values[i];
      if (v !== null && v !== undefined) return v;
    }
    return null;
  };
  return (
    <figure>
      <figcaption id={`${id}-t`} className="mb-2 text-sm font-semibold">
        {title}
      </figcaption>
      <ul className="mb-2 flex flex-wrap gap-4 text-xs" aria-hidden="true">
        {lines.map((l) => (
          <li key={l.label} className="flex items-center gap-1.5">
            <span className={`inline-block h-1 w-5 rounded ${LEGEND_FILL[l.tone]}`} />
            {l.label}
          </li>
        ))}
      </ul>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-2xl" role="img" aria-labelledby={`${id}-t`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="stroke-slate-200 dark:stroke-slate-700" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="fill-slate-600 text-[11px] dark:fill-slate-400">
              {format(t)}
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="stroke-slate-400 dark:stroke-slate-500" />
        {lines.map((l) => {
          let d = '';
          let pen = false;
          idx.forEach((i, k) => {
            const v = l.values[i];
            if (v === null || v === undefined || !Number.isFinite(v)) {
              pen = false;
              return;
            }
            d += `${pen ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`;
            pen = true;
          });
          return (
            <path key={l.label} d={d} fill="none" strokeWidth={2} strokeDasharray={LINE_DASH[l.tone]} className={LINE_STROKE[l.tone]} />
          );
        })}
        <text x={pad.l} y={H - 8} className="fill-slate-600 text-[11px] dark:fill-slate-400">
          {dates[0] ?? ''}
        </text>
        <text x={W - pad.r} y={H - 8} textAnchor="end" className="fill-slate-600 text-[11px] dark:fill-slate-400">
          {dates[n - 1] ?? ''}
        </text>
      </svg>
      <div className="sr-only">
        <table>
          <caption>{title}: final values</caption>
          <tbody>
            {lines.map((l) => {
              const v = last(l);
              return (
                <tr key={l.label}>
                  <th scope="row">{l.label}</th>
                  <td>{v === null ? 'not available' : format(v)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/** 0–100 horizontal meter drawn in SVG (no inline styles, CSP-safe). */
export function ScoreMeter({ score, label }: { score: number | null; label: string }) {
  const s = score ?? 0;
  const tone =
    score === null ? 'fill-slate-300 dark:fill-slate-700' : s < 34 ? 'fill-emerald-500' : s < 67 ? 'fill-amber-500' : 'fill-rose-500';
  return (
    <svg
      viewBox="0 0 100 8"
      className="h-2.5 w-full"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score ?? undefined}
      aria-valuetext={score === null ? 'Not scored' : `${s} out of 100`}
      preserveAspectRatio="none"
    >
      <rect width="100" height="8" rx="4" className="fill-slate-200 dark:fill-slate-800" />
      {score !== null && <rect width={Math.max(2, s)} height="8" rx="4" className={tone} />}
    </svg>
  );
}
