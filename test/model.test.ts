import { describe, expect, it } from 'vitest';
import { fitLogistic, predict, solveSpd } from '../src/model/logistic.js';
import { twoProportionZ, wilson } from '../src/util/stats.js';
import { Rng } from '../src/util/rng.js';

describe('logistic regression', () => {
  it('recovers known coefficients from simulated data', () => {
    const rng = new Rng(7);
    const truth = [2.0, -3.0, 1.0];
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 6000; i++) {
      const x = [1, rng.chance(0.4) ? 1 : 0, rng.chance(0.5) ? 1 : 0];
      X.push(x);
      y.push(rng.next() < predict(truth, x) ? 1 : 0);
    }
    const w = fitLogistic(X, y, { l2: 1e-3 });
    w.forEach((wi, i) => expect(Math.abs(wi - truth[i])).toBeLessThan(0.25));
  });

  it('is deterministic and handles separable data through the penalty', () => {
    const X = [[1, 1], [1, 1], [1, 0], [1, 0]];
    const y = [1, 1, 0, 0];
    const a = fitLogistic(X, y, { l2: 1 });
    const b = fitLogistic(X, y, { l2: 1 });
    expect(a).toEqual(b);
    expect(a.every(Number.isFinite)).toBe(true);
    expect(predict(a, [1, 1])).toBeGreaterThan(0.5);
  });

  it('solves a symmetric positive definite system', () => {
    const x = solveSpd([[4, 1], [1, 3]], [1, 2]);
    expect(x[0]).toBeCloseTo(1 / 11, 10);
    expect(x[1]).toBeCloseTo(7 / 11, 10);
  });
});

describe('statistics', () => {
  it('computes Wilson intervals', () => {
    const [lo, hi] = wilson(0, 30);
    expect(lo).toBe(0);
    expect(hi).toBeCloseTo(0.1135, 3);
    const [lo2, hi2] = wilson(50, 100);
    expect(lo2).toBeCloseTo(0.4038, 3);
    expect(hi2).toBeCloseTo(0.5962, 3);
  });
  it('computes a two-proportion z statistic', () => {
    expect(twoProportionZ(50, 100, 50, 100)).toBe(0);
    expect(twoProportionZ(80, 100, 50, 100)).toBeGreaterThan(4);
  });
});
