import type { Profile } from '../core/sampleGen';

export interface SampleInfo {
  id: Profile;
  label: string;
  description: string;
}

export const SAMPLES: readonly SampleInfo[] = [
  {
    id: 'disposition',
    label: 'Disposition-heavy investor',
    description: 'Sells winners fast, holds losers, dumps losers once they get back to cost.',
  },
  {
    id: 'overtrader',
    label: 'Overtrader',
    description: 'Buys stocks the day after big moves at round-number prices and flips them within days.',
  },
  { id: 'disciplined', label: 'Disciplined investor', description: 'Equal-weight basket, trades rarely and cuts the weakest holding.' },
];

export async function fetchSample(id: Profile): Promise<string> {
  const res = await fetch(`${import.meta.env.BASE_URL}samples/${id}.csv`, { credentials: 'omit' });
  if (!res.ok) throw new Error('Could not load the sample file.');
  return res.text();
}
