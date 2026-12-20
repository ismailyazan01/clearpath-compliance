// Text clean-up shared by the PDF and web page readers. Deliberately narrow: it fixes characters
// that only exist because of how files store text (ligatures, soft hyphens, odd spaces), and
// leaves everything a consumer reads (footnote marks, symbols, punctuation) exactly as it is.

const LIGATURES: Record<string, string> = {
  '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl', '\uFB05': 'st', '\uFB06': 'st',
};

/** One line of text: ligatures spelled out, invisible characters removed, any run of spaces made one space. */
export function cleanLine(s: string): string {
  return s
    .replace(/[\uFB00-\uFB06]/g, (c) => LIGATURES[c])
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\s\u00A0\u2000-\u200A\u202F\u205F\u3000]+/g, ' ')
    .trim();
}

/** Joins lines into text: no blank lines at either end, never more than one blank line in a row. */
export function joinLines(lines: string[]): string {
  const out: string[] = [];
  for (const l of lines) {
    if (!l && (!out.length || !out[out.length - 1])) continue;
    out.push(l);
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join('\n');
}

/** Most text the readers keep from one file: far more than any ad, so hitting it means the wrong file. */
export const MAX_TEXT = 50_000;

export const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export const plural = (n: number, w: string, p = `${w}s`) => `${n} ${n === 1 ? w : p}`;

/** "1", "1 and 3", "1, 2 and 5" */
export function listOf(xs: (string | number)[]): string {
  const s = xs.map(String);
  return s.length <= 1 ? (s[0] ?? '') : `${s.slice(0, -1).join(', ')} and ${s[s.length - 1]}`;
}

export class ReadError extends Error {}
