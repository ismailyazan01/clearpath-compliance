// L2-regularized logistic regression fitted by Newton's method. Deterministic: zero start,
// fixed iteration cap, no randomness. Column 0 is the intercept and is not penalized.

export interface FitOptions { l2: number; maxIter?: number; tol?: number }

export function sigmoid(z: number): number {
  if (z >= 0) { const e = Math.exp(-z); return 1 / (1 + e); }
  const e = Math.exp(z);
  return e / (1 + e);
}

export function predict(w: number[], x: number[]): number {
  let z = 0;
  for (let j = 0; j < w.length; j++) z += w[j] * x[j];
  return sigmoid(z);
}

export function fitLogistic(X: number[][], y: number[], opts: FitOptions): number[] {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  const w = new Array<number>(d).fill(0);
  const maxIter = opts.maxIter ?? 50;
  const tol = opts.tol ?? 1e-8;
  for (let iter = 0; iter < maxIter; iter++) {
    const g = new Array<number>(d).fill(0);
    const H: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    for (let i = 0; i < n; i++) {
      const xi = X[i];
      const p = predict(w, xi);
      const r = y[i] - p;
      const wt = Math.max(p * (1 - p), 1e-10);
      for (let a = 0; a < d; a++) {
        if (xi[a] === 0) continue;
        g[a] += r * xi[a];
        for (let b = a; b < d; b++) if (xi[b] !== 0) H[a][b] += wt * xi[a] * xi[b];
      }
    }
    for (let a = 0; a < d; a++) {
      for (let b = 0; b < a; b++) H[a][b] = H[b][a];
      const pen = a === 0 ? 1e-6 : opts.l2;
      g[a] -= pen * w[a];
      H[a][a] += pen;
    }
    const step = solveSpd(H, g);
    let maxStep = 0;
    for (let a = 0; a < d; a++) { w[a] += step[a]; maxStep = Math.max(maxStep, Math.abs(step[a])); }
    if (maxStep < tol) break;
  }
  return w;
}

/** Solve A x = b for symmetric positive-definite A (Cholesky). */
export function solveSpd(A: number[][], b: number[]): number[] {
  const n = b.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) L[i][i] = Math.sqrt(Math.max(s, 1e-12));
      else L[i][j] = s / L[j][j];
    }
  }
  const z = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * z[k];
    z[i] = s / L[i][i];
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = z[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}
