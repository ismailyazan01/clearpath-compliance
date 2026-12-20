// Word-level diff (LCS) between two versions of ad copy, so reviewers see only what changed.
export type Seg = { t: 'same' | 'add' | 'del'; s: string };

const tokens = (s: string) => s.match(/\s+|\$?\d[\d,]*(?:\.\d+)?%?|\w+|[^\s\w]/g) ?? [];

export function diffWords(a: string, b: string): Seg[] {
  const x = tokens(a), y = tokens(b);
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: Seg[] = [];
  const push = (t: Seg['t'], s: string) => { const last = out[out.length - 1]; if (last && last.t === t) last.s += s; else out.push({ t, s }); };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { push('same', x[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push('del', x[i++]);
    else push('add', y[j++]);
  }
  while (i < n) push('del', x[i++]);
  while (j < m) push('add', y[j++]);
  return out;
}
