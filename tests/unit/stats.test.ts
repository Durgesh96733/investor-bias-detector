import { describe, expect, it } from 'vitest';
import {
  binomialUpperTail,
  clamp01,
  erf,
  lnGamma,
  mannWhitney,
  median,
  normalCdf,
  oneProportionZ,
  percentileSorted,
  twoProportionZ,
  twoSidedP,
  wilsonLower,
} from '../../src/core/stats';

describe('stats', () => {
  it('normal CDF and erf match reference values', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normalCdf(-1.645)).toBeCloseTo(0.05, 3);
    expect(erf(-0.5)).toBeCloseTo(-0.5205, 4);
    expect(twoSidedP(1.96)).toBeCloseTo(0.05, 3);
  });

  it('two-proportion z-test matches a hand calculation', () => {
    const r = twoProportionZ(10, 20, 0, 10);
    expect(r?.z).toBeCloseTo(2.7386, 3);
    expect(r?.p).toBeCloseTo(0.00617, 4);
    expect(twoProportionZ(1, 0, 1, 2)).toBeNull();
    expect(twoProportionZ(0, 5, 0, 5)).toBeNull();
  });

  it('one-proportion z-test', () => {
    expect(oneProportionZ(30, 100, 0.1)?.z).toBeCloseTo(6.6667, 3);
    expect(oneProportionZ(1, 0, 0.1)).toBeNull();
    expect(oneProportionZ(1, 10, 1)).toBeNull();
  });

  it('lnGamma matches factorials', () => {
    expect(lnGamma(5)).toBeCloseTo(Math.log(24), 8);
    expect(lnGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 8);
    expect(lnGamma(0.25)).toBeCloseTo(1.2880225246980774, 8);
  });

  it('binomial upper tail matches brute force', () => {
    const brute = (k: number, n: number, p: number) => {
      let s = 0;
      for (let i = k; i <= n; i++) {
        let c = 1;
        for (let j = 0; j < i; j++) c = (c * (n - j)) / (j + 1);
        s += c * p ** i * (1 - p) ** (n - i);
      }
      return s;
    };
    expect(binomialUpperTail(3, 10, 0.1)).toBeCloseTo(brute(3, 10, 0.1), 10);
    expect(binomialUpperTail(15, 40, 0.25)).toBeCloseTo(brute(15, 40, 0.25), 10);
    expect(binomialUpperTail(0, 10, 0.1)).toBe(1);
    expect(binomialUpperTail(11, 10, 0.1)).toBe(0);
    expect(binomialUpperTail(2, 10, 0)).toBe(0);
    expect(binomialUpperTail(2, 10, 1)).toBe(1);
    expect(binomialUpperTail(4000, 50000, 0.1)).toBeCloseTo(1, 6);
  });

  it('median and nearest-rank percentile', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    const s = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(percentileSorted(s, 0.9)).toBe(9);
    expect(percentileSorted(s, 0)).toBe(1);
    expect(percentileSorted([], 0.5)).toBeNaN();
  });

  it('Mann–Whitney U detects a shift and handles ties', () => {
    const r = mannWhitney([10, 11, 12, 13, 14, 15], [1, 2, 3, 4, 5, 6]);
    expect(r?.z).toBeGreaterThan(2.5);
    expect(r?.p).toBeLessThan(0.01);
    expect(mannWhitney([1], [2, 3])).toBeNull();
    expect(mannWhitney([1, 1], [1, 1])).toBeNull();
    expect(Math.abs(mannWhitney([1, 2, 2, 3], [1, 2, 2, 3])?.z ?? 1)).toBeLessThan(1e-9);
  });

  it('Wilson lower bound and clamp', () => {
    expect(wilsonLower(0, 0)).toBe(0);
    expect(wilsonLower(3, 12)).toBeCloseTo(0.1046, 3);
    expect(wilsonLower(50, 100)).toBeLessThan(0.5);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(0.3)).toBe(0.3);
  });
});
