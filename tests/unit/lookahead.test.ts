import { describe, expect, it } from 'vitest';
import { analyze, type AnalysisResult } from '../../src/core/analyze';
import { PriceBook } from '../../src/core/prices';
import { generateInvestor, mulberry32, syntheticUniverse } from '../../src/core/sampleGen';
import { prepareTrades } from '../../src/core/trades';
import type { PriceSeries } from '../../src/core/types';

/**
 * Look-ahead guard: any metric evaluated at date D must not change when prices
 * after D change. If code ever reads a future price these tests fail.
 */

const u = syntheticUniverse(20, 1100, 21);
const full = new PriceBook(u.series);

/** Replace every bar dated after `cut` with wild values (or drop it). */
function poisonAfter(cut: string, mode: 'scramble' | 'truncate'): PriceBook {
  const rand = mulberry32(99);
  return new PriceBook(
    u.series.map((s): PriceSeries => {
      if (mode === 'truncate') {
        const n = s.dates.filter((d) => d <= cut).length;
        return { ...s, dates: s.dates.slice(0, n), close: s.close.slice(0, n), volume: s.volume.slice(0, n) };
      }
      return {
        ...s,
        close: s.close.map((c, i) => ((s.dates[i] as string) > cut ? c * (0.01 + rand() * 100) : c)),
        volume: s.volume.map((v, i) => ((s.dates[i] as string) > cut ? v * 1000 * rand() : v)),
      };
    }),
  );
}

const strip = (r: AnalysisResult) => JSON.parse(JSON.stringify(r)) as unknown;

describe.each(['disposition', 'overtrader'] as const)('no look-ahead — %s investor', (profile) => {
  const trades = prepareTrades(generateInvestor(profile, full, u.symbols, 5), { dropDuplicates: false }).trades;
  const end = trades[trades.length - 1]?.date as string;
  const base = analyze({ trades, prices: full, method: 'fifo' });

  it.each(['scramble', 'truncate'] as const)('whole result is unchanged when prices after the last trade are %sd', (mode) => {
    const r = analyze({ trades, prices: poisonAfter(end, mode), method: 'fifo' });
    expect(strip(r)).toEqual(strip(base));
  });

  it('per-day results up to D are unchanged when prices after D are scrambled', () => {
    const saleDays = base.biases.disposition.details.perDay.map((p) => p.date);
    const cuts = [saleDays[3], saleDays[Math.floor(saleDays.length / 2)], saleDays[saleDays.length - 2]].filter((x): x is string => !!x);
    expect(cuts.length).toBe(3);
    for (const cut of cuts) {
      const r = analyze({ trades, prices: poisonAfter(cut, 'scramble'), method: 'fifo' });
      const upTo = <T extends { date: string }>(xs: readonly T[]) => xs.filter((x) => x.date <= cut);
      expect(upTo(r.biases.disposition.details.perDay)).toEqual(upTo(base.biases.disposition.details.perDay));
      expect(upTo(r.biases.overconfidence.details.equity)).toEqual(upTo(base.biases.overconfidence.details.equity));
      expect(upTo(r.biases.attention.drivers)).toEqual(upTo(base.biases.attention.drivers));
      expect(upTo(r.biases.anchoring.drivers)).toEqual(upTo(base.biases.anchoring.drivers));
    }
  });
});
