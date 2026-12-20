// Small, dependency-free statistics helpers.

/** Wilson score interval for a binomial proportion. Returns [lo, hi]; [0, 1] when n = 0. */
export function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Two-proportion z statistic (pooled). Positive when group A's rate is higher. */
export function twoProportionZ(a: number, nA: number, b: number, nB: number): number {
  if (nA === 0 || nB === 0) return 0;
  const pA = a / nA, pB = b / nB;
  const p = (a + b) / (nA + nB);
  const se = Math.sqrt(p * (1 - p) * (1 / nA + 1 / nB));
  if (se === 0) return 0;
  return (pA - pB) / se;
}

export interface Stratum { a: number; n1: number; c: number; n2: number }

/**
 * Mantel-Haenszel z for a 2x2 table per stratum: group 1 has a successes out of n1, group 2 has
 * c out of n2. Compares the groups within each stratum and pools the evidence, so a difference in
 * mix (say, one group sees more of an easy stratum) doesn't read as a difference in behavior.
 * Positive when group 1's rate is higher. Strata without both groups, or without variation, add
 * nothing. With one stratum it equals the pooled two-proportion z times sqrt((N - 1) / N).
 */
export function mantelHaenszelZ(strata: Stratum[]): number {
  let obs = 0, exp = 0, v = 0;
  for (const { a, n1, c, n2 } of strata) {
    const n = n1 + n2;
    if (n1 === 0 || n2 === 0 || n < 2) continue;
    const m1 = a + c, m0 = n - m1;
    obs += a;
    exp += (n1 * m1) / n;
    v += (n1 * n2 * m1 * m0) / (n * n * (n - 1));
  }
  return v > 0 ? (obs - exp) / Math.sqrt(v) : 0;
}

export function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const s = [...values].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function mean(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function round(x: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Standard normal CDF (Abramowitz and Stegun 26.2.17; absolute error below 7.5e-8). */
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const tail = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - tail : tail;
}

/** The q-quantile (0 to 1) of values sorted ascending, interpolating linearly between ranks. */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const h = (sorted.length - 1) * q;
  const lo = Math.floor(h);
  return lo + 1 < sorted.length ? sorted[lo] + (h - lo) * (sorted[lo + 1] - sorted[lo]) : sorted[lo];
}

/** A source of uniform numbers in [0, 1), such as the seeded Rng. */
export interface Uniform { next(): number }

/** A standard normal deviate (Box-Muller). */
export function sampleNormal(rng: Uniform): number {
  const u = 1 - rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
}

/** A Gamma(shape, 1) deviate: Marsaglia and Tsang, with the U^(1/shape) boost for shape below 1. */
export function sampleGamma(rng: Uniform, shape: number): number {
  if (shape < 1) return sampleGamma(rng, shape + 1) * Math.pow(1 - rng.next(), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { x = sampleNormal(rng); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = 1 - rng.next();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** A Dirichlet(alpha) deviate: independent gammas, normalized. */
export function sampleDirichlet(rng: Uniform, alpha: number[]): number[] {
  const g = alpha.map((a) => sampleGamma(rng, a));
  const total = g.reduce((a, b) => a + b, 0);
  return total > 0 ? g.map((x) => x / total) : alpha.map(() => 1 / alpha.length);
}

/** The central range of a Binomial(n, p) count holding at least `level` of its probability. */
export function binomialRange(n: number, p: number, level = 0.95): [number, number] {
  if (p <= 0) return [0, 0];
  if (p >= 1) return [n, n];
  const log = [n * Math.log(1 - p)];
  for (let k = 0; k < n; k++) log.push(log[k] + Math.log((n - k) / (k + 1)) + Math.log(p / (1 - p)));
  const top = Math.max(...log);
  const w = log.map((x) => Math.exp(x - top));
  const total = w.reduce((a, b) => a + b, 0);
  const tail = (1 - level) / 2;
  let acc = 0, lo = -1, hi = n;
  for (let k = 0; k <= n; k++) {
    acc += w[k] / total;
    if (lo < 0 && acc >= tail) lo = k;
    if (acc >= 1 - tail) { hi = k; break; }
  }
  return [Math.max(0, lo), hi];
}
