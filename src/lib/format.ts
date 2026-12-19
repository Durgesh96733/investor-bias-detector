export function pct(x: number | null | undefined, dp = 1): string {
  return x === null || x === undefined || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(dp)}%`;
}

export function inr(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return `₹${x.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function num(x: number | null | undefined, dp = 2): string {
  return x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toFixed(dp);
}

export function pValue(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  return p < 0.001 ? '< 0.001' : p.toFixed(3);
}

export function scoreBand(score: number | null): { label: string; tone: 'low' | 'mid' | 'high' | 'none' } {
  if (score === null) return { label: 'Not scored', tone: 'none' };
  if (score < 34) return { label: 'Low', tone: 'low' };
  if (score < 67) return { label: 'Moderate', tone: 'mid' };
  return { label: 'High', tone: 'high' };
}
