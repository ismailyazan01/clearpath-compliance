import { describe, expect, it } from 'vitest';
import { Rng } from '../src/util/rng.js';
import { binomialRange, mantelHaenszelZ, normalCdf, quantile, sampleDirichlet, sampleGamma, twoProportionZ } from '../src/util/stats.js';

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('stats', () => {
  it('normal CDF matches known values', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 6);
    expect(normalCdf(-1.959964)).toBeCloseTo(0.025, 6);
    expect(normalCdf(3)).toBeCloseTo(0.99865, 5);
  });

  it('quantile interpolates between ranks', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
    expect(quantile([7], 0.975)).toBe(7);
  });

  it('gamma deviates have the right mean and variance, below and above shape 1', () => {
    const rng = new Rng(42);
    for (const shape of [0.5, 1, 3, 40]) {
      const xs = Array.from({ length: 40000 }, () => sampleGamma(rng, shape));
      const m = mean(xs);
      const v = mean(xs.map((x) => (x - m) ** 2));
      expect(m).toBeGreaterThan(shape * 0.97);
      expect(m).toBeLessThan(shape * 1.03);
      expect(v).toBeGreaterThan(shape * 0.92);
      expect(v).toBeLessThan(shape * 1.08);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    }
  });

  it('dirichlet deviates sum to one with mean alpha over its total', () => {
    const rng = new Rng(7);
    const alpha = [10.5, 3.5, 0.5];
    const draws = Array.from({ length: 20000 }, () => sampleDirichlet(rng, alpha));
    for (const d of draws) expect(d.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    alpha.forEach((a, k) => expect(mean(draws.map((d) => d[k]))).toBeCloseTo(a / 14.5, 2));
  });

  it('binomial range covers the central 95%', () => {
    // Binomial(10, 0.5): P(X <= 1) = 0.0107, P(X <= 2) = 0.0547, P(X <= 7) = 0.9453, P(X <= 8) = 0.9893.
    expect(binomialRange(10, 0.5)).toEqual([2, 8]);
    expect(binomialRange(50, 0.1)).toEqual([1, 9]);
    expect(binomialRange(5, 0)).toEqual([0, 0]);
    expect(binomialRange(5, 1)).toEqual([5, 5]);
    expect(binomialRange(0, 0.3)).toEqual([0, 0]);
  });
});

describe('Mantel-Haenszel z', () => {
  it('reduces to the two-proportion z (times sqrt((N-1)/N)) for one stratum', () => {
    const z = mantelHaenszelZ([{ a: 30, n1: 50, c: 20, n2: 60 }]);
    expect(z).toBeCloseTo(twoProportionZ(30, 50, 20, 60) * Math.sqrt(109 / 110), 10);
  });
  it('sees no difference when groups behave the same within each stratum, whatever their mix', () => {
    // Group 1 mostly sees an easy stratum (90% accepted), group 2 mostly a hard one (10%).
    // Crude rates differ a lot; within each stratum they are identical.
    const strata = [{ a: 36, n1: 40, c: 9, n2: 10 }, { a: 1, n1: 10, c: 4, n2: 40 }];
    const crude = twoProportionZ(37, 50, 13, 50);
    expect(Math.abs(crude)).toBeGreaterThan(4);
    expect(mantelHaenszelZ(strata)).toBeCloseTo(0, 10);
  });
  it('ignores strata missing a group or without variation', () => {
    expect(mantelHaenszelZ([{ a: 5, n1: 5, c: 0, n2: 0 }, { a: 3, n1: 3, c: 4, n2: 4 }])).toBe(0);
  });
});
