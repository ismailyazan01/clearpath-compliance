// Text normalization that keeps a map back to the original, so every finding can quote the
// original text verbatim (the audit never paraphrases evidence).

import type { Span } from '../types.js';

export interface NormText {
  original: string;
  /** Lowercased, NFKC-normalized text; quotes/dashes unified; whitespace collapsed to single spaces. */
  text: string;
  /** map[i] = UTF-16 index in `original` of the character that produced text[i]. */
  map: number[];
  /** Indexes in `text` of spaces that replaced whitespace containing a line break. */
  breaks: Set<number>;
  /** Sentence / line boundaries as [start, end) in `text`. */
  sentences: [number, number][];
}

const SINGLE_QUOTES = new Set(['\u2018', '\u2019', '\u201B', '\u2032', '`']);
const DOUBLE_QUOTES = new Set(['\u201C', '\u201D', '\u201F', '\u2033']);
const DASHES = new Set(['\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212']);

export function normalize(original: string): NormText {
  let text = '';
  const map: number[] = [];
  const breaks = new Set<number>();
  let pendingSpace = false;
  let pendingBreak = false;
  let pendingIdx = 0;
  for (let i = 0; i < original.length;) {
    const cp = original.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const len = ch.length;
    if (/\s/u.test(ch)) {
      if (!pendingSpace) pendingIdx = i;
      pendingSpace = true;
      if (ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029') pendingBreak = true;
      i += len;
      continue;
    }
    let rep: string;
    if (SINGLE_QUOTES.has(ch)) rep = "'";
    else if (DOUBLE_QUOTES.has(ch)) rep = '"';
    else if (DASHES.has(ch)) rep = '-';
    else rep = ch.normalize('NFKC').toLowerCase();
    if (pendingSpace && text.length > 0) {
      if (pendingBreak) breaks.add(text.length);
      text += ' ';
      map.push(pendingIdx);
    }
    pendingSpace = false;
    pendingBreak = false;
    for (let k = 0; k < rep.length; k++) { text += rep[k]; map.push(i); }
    i += len;
  }
  return { original, text, map, breaks, sentences: splitSentences(text, breaks) };
}

const ABBREV = /\be\.g$|\bi\.e$|\bno$|\bst$|\bste$|\bvs$|\bmr$|\bmrs$|\bms$|\bdr$|\bjr$|\bsr$/;
/** A single letter before the period ("J. Park"), which is an initial, not a sentence end. */
const isInitial = (text: string, i: number) => /[a-z]/.test(text[i - 1] ?? '') && (i < 2 || text[i - 2] === ' ' || text[i - 2] === '(');

function splitSentences(text: string, breaks: Set<number>): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const isBreak = breaks.has(i);
    // Sentence end: . ! ? followed by space/end (so "7.99%" and "e.g." mid-word don't split), or a line break.
    const isPunctEnd = (c === '.' || c === '!' || c === '?') && (i + 1 === text.length || text[i + 1] === ' ')
      && !(c === '.' && (ABBREV.test(text.slice(Math.max(0, i - 4), i)) || isInitial(text, i)));
    if (isBreak) {
      if (i > start) out.push([start, i]);
      start = i + 1;
    } else if (isPunctEnd) {
      out.push([start, i + 1]);
      start = i + 1;
      while (start < text.length && text[start] === ' ') start++;
      i = start - 1;
    }
  }
  if (start < text.length) out.push([start, text.length]);
  return out.filter(([a, b]) => b > a);
}

/** Convert a [start, end) range in normalized text to a quoted span of the original. */
export function toSpan(nt: NormText, start: number, end: number): Span {
  if (end <= start || start >= nt.map.length) return { start: 0, end: 0, quote: '' };
  const os = nt.map[start];
  const lastOrig = nt.map[Math.min(end, nt.map.length) - 1];
  const cp = nt.original.codePointAt(lastOrig)!;
  const oe = lastOrig + String.fromCodePoint(cp).length;
  return { start: os, end: oe, quote: nt.original.slice(os, oe) };
}

export function sentenceIndexAt(nt: NormText, pos: number): number {
  for (let i = 0; i < nt.sentences.length; i++) {
    const [a, b] = nt.sentences[i];
    if (pos >= a && pos < b) return i;
  }
  return -1;
}

export function sentenceRangeAt(nt: NormText, pos: number): [number, number] {
  const i = sentenceIndexAt(nt, pos);
  return i >= 0 ? nt.sentences[i] : [pos, pos];
}

export interface Match { start: number; end: number; groups: (string | undefined)[] }

const regexCache = new Map<string, RegExp>();
/** Compile (and cache) a pattern from reference data as a global regex. Patterns run on normalized lowercase text. */
export function rx(pattern: string): RegExp {
  let r = regexCache.get(pattern);
  if (!r) {
    r = new RegExp(pattern, 'g');
    regexCache.set(pattern, r);
  }
  r.lastIndex = 0;
  return r;
}

export function findAll(text: string, pattern: string, from = 0, to = text.length): Match[] {
  const slice = text.slice(from, to);
  const out: Match[] = [];
  const r = rx(pattern);
  let m: RegExpExecArray | null;
  while ((m = r.exec(slice)) !== null) {
    if (m[0].length === 0) { r.lastIndex++; continue; }
    out.push({ start: from + m.index, end: from + m.index + m[0].length, groups: m.slice(1) });
  }
  return out;
}

export function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

export function within(inner: { start: number; end: number }, outer: { start: number; end: number }): boolean {
  return inner.start >= outer.start && inner.end <= outer.end;
}

/** Normalize a short reference string (e.g. a disclosure) for substring matching. */
export function normalizeForMatch(s: string): string {
  return normalize(s).text.replace(/[.!?]+$/, '').trim();
}
