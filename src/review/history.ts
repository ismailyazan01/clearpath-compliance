// Past decisions imported from the Excel-and-email era, as plain business records: what was
// submitted, what was decided, by whom, when, and what reviewers wrote. Pure, so the converter
// (scripts/import-history.ts) and the web app share it.
//
// What this deliberately does NOT contain: any re-check of past approvals against the rules, any
// flag or consistency finding. Finding past approvals that broke rules is the counsel-directed
// historical audit's job (docs/AUDIT.md), and its results are privileged. Here the history is
// shown as it was recorded.

import type { Channel, HistoricalItem, LiveStatus, OfferType, Product, ReferenceData } from '../types.js';
import { CHANNELS, OFFER_TYPES, PRODUCTS } from '../types.js';
import { categorizeDeterministic } from '../categorize/feedback.js';
import { normalizeForMatch } from '../util/text.js';
import { businessDaysBetween } from './time.js';
import type { Baseline } from './model.js';

export const HISTORY_KIND = 'clearpath-review-history';
export const HISTORY_VERSION = 1;

export type HistoryOutcome = 'approved' | 'approved_with_conditions' | 'rejected' | 'withdrawn';
const OUTCOMES: HistoryOutcome[] = ['approved', 'approved_with_conditions', 'rejected', 'withdrawn'];

export interface HistoryReason { reasonId: string; quote: string; source: string }
export interface HistoryFeedback { from: string; date?: string; subject: string; text: string }

export interface HistoryRecord {
  id: string;
  idGenerated: boolean;
  source: { file: string; sheet?: string; row?: number };
  title: string;
  product?: Product;
  offerType?: OfferType;
  offerTypeInferred: boolean;
  channel?: Channel;
  platform?: string;
  partner?: string;
  requester?: string;
  reviewer?: string;
  dateIn?: string;
  decisionDate?: string;
  /** True when the decision date came from the tracker's own approved/decision-date column. */
  decisionDateFromTracker: boolean;
  outcome: HistoryOutcome;
  statusRaw: string;
  rounds?: number;
  notes?: string;
  copy?: string;
  live: LiveStatus;
  expiresOn?: string;
  /** Reasons from the fixed taxonomy, found in the notes and compliance emails, each with its verbatim quote. */
  reasons: HistoryReason[];
  /** Compliance-authored emails about the item (quoted history stripped), oldest first. */
  feedback: HistoryFeedback[];
}

export interface HistorySource { path: string; sha256: string; bytes: number; files?: number }

export interface HistoryFile {
  kind: typeof HISTORY_KIND;
  version: typeof HISTORY_VERSION;
  generatedAt: string;
  asOf: string;
  label: string;
  synthetic: boolean;
  sources: HistorySource[];
  counts: { trackerRows: number; records: number; skippedOpen: number; emailsLinked: number; withCopy: number };
  records: HistoryRecord[];
}

const MAX_FEEDBACK = 8;
const MAX_FEEDBACK_CHARS = 2000;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function outcomeOf(it: HistoricalItem): HistoryOutcome | undefined {
  return OUTCOMES.includes(it.decision as HistoryOutcome) ? (it.decision as HistoryOutcome) : undefined;
}

/** Turns the audit importer's rows into history records. Open rows (pending, unknown) are left out: they belong in the tool's queue, not its history. */
export function toHistoryRecords(items: HistoricalItem[], ref: ReferenceData): { records: HistoryRecord[]; skippedOpen: number } {
  const records: HistoryRecord[] = [];
  let skippedOpen = 0;
  for (const it of items) {
    const outcome = outcomeOf(it);
    if (!outcome) { skippedOpen++; continue; }
    const seen = new Set<string>();
    const reasons: HistoryReason[] = [];
    for (const l of categorizeDeterministic(it, ref)) {
      if (seen.has(l.reasonId)) continue;
      seen.add(l.reasonId);
      reasons.push({ reasonId: l.reasonId, quote: l.quote, source: l.source });
    }
    const feedback = it.emails.filter((e) => e.isCompliance && e.body.trim()).slice(-MAX_FEEDBACK).map((e) => ({
      from: e.fromName || e.from, date: e.date, subject: e.subject, text: clip(e.body.trim(), MAX_FEEDBACK_CHARS),
    }));
    records.push({
      id: it.id, idGenerated: it.idGenerated, source: it.source,
      title: (it.description ?? '').trim() || it.id,
      product: it.product, offerType: it.offerType, offerTypeInferred: it.offerTypeInferred,
      channel: it.channel, platform: it.platform, partner: it.partner,
      requester: it.requester, reviewer: it.reviewer,
      dateIn: it.dateIn, decisionDate: it.decisionDate, decisionDateFromTracker: it.decisionDateSource === 'approved_date',
      outcome, statusRaw: it.statusRaw, rounds: it.rounds, notes: it.notes?.trim() || undefined,
      copy: it.copyText?.trim() || undefined, live: it.live, expiresOn: it.expiresOn,
      reasons, feedback,
    });
  }
  records.sort((a, b) => (b.decisionDate ?? '').localeCompare(a.decisionDate ?? '') || a.id.localeCompare(b.id));
  return { records, skippedOpen };
}

const isDecided = (o: HistoryOutcome) => o !== 'withdrawn';
const isApproved = (o: HistoryOutcome) => o === 'approved' || o === 'approved_with_conditions';

/**
 * The "before" numbers, with the same definitions as the dashboard's in-tool figures:
 * business days from date in to the decision (rows whose decision date came from the tracker),
 * rounds from the tracker's round column, and approval in round 1 out of all decided rows.
 */
export function historyBaseline(records: HistoryRecord[], source: string): Baseline {
  const decided = records.filter((r) => isDecided(r.outcome) && r.dateIn && r.decisionDate && r.decisionDateFromTracker);
  const days = decided.map((r) => businessDaysBetween(r.dateIn!, r.decisionDate!)).sort((a, b) => a - b);
  const m = days.length >> 1;
  const rounds = decided.map((r) => r.rounds).filter((x): x is number => typeof x === 'number');
  return {
    source,
    decided: decided.length,
    medianBusinessDaysToDecision: days.length ? (days.length % 2 ? days[m] : (days[m - 1] + days[m]) / 2) : undefined,
    meanRounds: rounds.length ? rounds.reduce((a, b) => a + b, 0) / rounds.length : undefined,
    firstPassApprovalRate: decided.length ? decided.filter((r) => isApproved(r.outcome) && r.rounds === 1).length / decided.length : undefined,
  };
}

export class HistoryFileError extends Error {}

const isStr = (x: unknown): x is string => typeof x === 'string';
const optStr = (x: unknown) => x === undefined || isStr(x);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Checks a history file before it is imported; every problem is reported in plain words. */
export function parseHistoryFile(text: string): HistoryFile {
  let f: HistoryFile;
  try { f = JSON.parse(text); } catch { throw new HistoryFileError('This is not a history file: it is not valid JSON.'); }
  if (!f || f.kind !== HISTORY_KIND) throw new HistoryFileError('This is not a ClearPath history file. Create one with "npm run history".');
  if (f.version !== HISTORY_VERSION) throw new HistoryFileError(`This history file is version ${f.version}; this app reads version ${HISTORY_VERSION}.`);
  if (!Array.isArray(f.records)) throw new HistoryFileError('The history file has no records.');
  const bad: string[] = [];
  const ids = new Set<string>();
  f.records.forEach((r, i) => {
    const where = `record ${i + 1}${isStr(r?.id) && r.id.trim() ? ` (${r.id})` : ''}`;
    if (!r || !isStr(r.id) || !r.id.trim()) { bad.push(`${where}: no ID`); return; }
    if (ids.has(r.id)) bad.push(`${where}: duplicate ID`);
    ids.add(r.id);
    if (!OUTCOMES.includes(r.outcome)) bad.push(`${where}: unknown outcome "${String(r.outcome)}"`);
    if (r.product !== undefined && !PRODUCTS.includes(r.product)) bad.push(`${where}: unknown product`);
    if (r.offerType !== undefined && !OFFER_TYPES.includes(r.offerType)) bad.push(`${where}: unknown offer type`);
    if (r.channel !== undefined && !CHANNELS.includes(r.channel)) bad.push(`${where}: unknown channel`);
    for (const k of ['dateIn', 'decisionDate', 'expiresOn'] as const) if (r[k] !== undefined && !(isStr(r[k]) && DATE.test(r[k]!))) bad.push(`${where}: ${k} is not a YYYY-MM-DD date`);
    if (!optStr(r.copy) || !optStr(r.notes) || !isStr(r.title)) bad.push(`${where}: text fields must be text`);
    if (!Array.isArray(r.reasons) || !Array.isArray(r.feedback)) bad.push(`${where}: reasons and feedback must be lists`);
  });
  if (bad.length) throw new HistoryFileError(`The history file has ${bad.length} problem${bad.length > 1 ? 's' : ''}: ${bad.slice(0, 5).join('; ')}${bad.length > 5 ? '; …' : ''}`);
  return f;
}

// ---------------------------------------------------------------------------
// Search

export interface HistoryQuery {
  text?: string;
  product?: Product;
  channel?: Channel;
  outcome?: 'approved' | 'rejected' | 'withdrawn';
  reasonId?: string;
}

export interface HistoryHit { record: HistoryRecord; snippet?: { field: 'copy' | 'notes' | 'feedback' | 'title'; before: string; match: string; after: string } }

const index = new WeakMap<HistoryRecord, string>();
const haystack = (r: HistoryRecord) => {
  let t = index.get(r);
  if (t === undefined) {
    t = normalizeForMatch([r.id, r.title, r.copy, r.notes, r.partner, ...r.feedback.map((f) => f.text), ...r.reasons.map((x) => x.quote)].filter(Boolean).join(' \n '));
    index.set(r, t);
  }
  return t;
};

/** Terms of a query: a "quoted phrase" stays together; other words must all appear. */
export function queryTerms(text: string): string[] {
  const out: string[] = [];
  const rx = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text))) { const t = normalizeForMatch(m[1] ?? m[2]); if (t) out.push(t); }
  return out;
}

function snippetOf(r: HistoryRecord, term: string): HistoryHit['snippet'] {
  const fields: [NonNullable<HistoryHit['snippet']>['field'], string | undefined][] = [['copy', r.copy], ['notes', r.notes], ['title', r.title], ...r.feedback.map((f) => ['feedback', f.text] as ['feedback', string])];
  for (const [field, text] of fields) {
    if (!text) continue;
    const i = text.toLowerCase().indexOf(term);
    if (i < 0) continue;
    return { field, before: (i > 60 ? '…' : '') + text.slice(Math.max(0, i - 60), i), match: text.slice(i, i + term.length), after: text.slice(i + term.length, i + term.length + 90) + (i + term.length + 90 < text.length ? '…' : '') };
  }
  return undefined;
}

export function searchHistory(records: HistoryRecord[], q: HistoryQuery) {
  const terms = queryTerms(q.text ?? '');
  const hits: HistoryHit[] = [];
  const counts = { approved: 0, rejected: 0, withdrawn: 0 };
  for (const r of records) {
    if (q.product && r.product !== q.product) continue;
    if (q.channel && r.channel !== q.channel) continue;
    if (q.reasonId && !r.reasons.some((x) => x.reasonId === q.reasonId)) continue;
    if (terms.length) { const h = haystack(r); if (!terms.every((t) => h.includes(t))) continue; }
    const group = isApproved(r.outcome) ? 'approved' : r.outcome;
    counts[group]++;
    if (q.outcome && group !== q.outcome) continue;
    hits.push({ record: r, snippet: terms.length ? snippetOf(r, terms[0]) : undefined });
  }
  return { hits, counts, terms };
}

export function historyRange(records: HistoryRecord[]) {
  const dates = records.map((r) => r.decisionDate).filter((d): d is string => !!d).sort();
  return { from: dates[0], to: dates[dates.length - 1] };
}
