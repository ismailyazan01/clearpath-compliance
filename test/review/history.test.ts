// History import: the audit's tracker-and-email importer turned into a searchable record of past
// decisions and the Excel-era "before" numbers.
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildHistory } from '../../src/import/history.js';
import {
  historyBaseline, historyRange, parseHistoryFile, queryTerms, searchHistory, HistoryFileError,
  type HistoryFile, type HistoryRecord,
} from '../../src/review/history.js';
import { emptyState } from '../../src/review/demo/seed.js';
import * as wf from '../../src/review/workflow.js';
import { REF_DIR, tmp } from '../helpers.js';
import { human, ref } from './helpers.js';

const DAY = '2026-12-14';
let clock = Date.parse(`${DAY}T09:00:00Z`);
const ctx = (): wf.Ctx => ({ ref, human, now: new Date((clock += 60_000)).toISOString() });

const TRACKER = [
  'Request ID,Date In,Requester,Channel,Product,Offer Type,Description,Reviewer,Status,Rounds,Approved Date,Notes,Final Copy',
  '2025-0101,2025-03-03,Jamie Ortiz,Paid social,Personal loan,Product,Spring refi carousel,Priya Shah,Approved,1,2025-03-05,,"Rates as low as 8.99% APR. Rates range from 8.99% to 35.99% APR."',
  '2025-0102,2025-03-03,Jamie Ortiz,Email,Personal loan,Product,Lowest rate email,Tom Becker,Rejected,2,2025-03-10,Missing the full APR range.,"The lowest rates in town, guaranteed."',
  '2025-0103,2025-03-04,Kim Lee,Affiliate,Credit card,Product,Partner banner,Priya Shah,Pending,1,,,',
  '2025-0104,2025-03-04,Kim Lee,Display,Credit card,Product,Old banner,,Withdrawn,1,,,',
].join('\n') + '\n';

const EMAIL = [
  'From: "Tom Becker" <marketing-compliance@clearpath.example>',
  'To: jamie.ortiz@clearpath.example',
  'Subject: [2025-0102] Review feedback',
  'Date: Mon, 10 Mar 2025 15:00:00 GMT',
  'Message-ID: <fb-0102@clearpath.example>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Please add a representative example before this goes out. "Lowest rates in town" also needs substantiation.',
  '',
].join('\r\n');

async function smallHistory() {
  const dir = tmp('cp-history-');
  mkdirSync(join(dir, 'emails'));
  writeFileSync(join(dir, 'tracker.csv'), TRACKER);
  writeFileSync(join(dir, 'emails', 'a.eml'), EMAIL);
  return buildHistory({ trackers: [join(dir, 'tracker.csv')], emailDir: join(dir, 'emails'), referenceDir: REF_DIR, asOf: '2025-04-01', label: 'Test tracker', generatedAt: '2025-04-01T00:00:00.000Z' });
}

const rec = (over: Partial<HistoryRecord> = {}): HistoryRecord => ({
  id: 'H-1', idGenerated: false, source: { file: 't.csv', row: 2 }, title: 'Ad', offerTypeInferred: false,
  decisionDateFromTracker: true, outcome: 'approved', statusRaw: 'Approved', live: 'unknown', reasons: [], feedback: [], ...over,
});
const fileOf = (records: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({
  kind: 'clearpath-review-history', version: 1, generatedAt: '2025-04-01T00:00:00.000Z', asOf: '2025-04-01', label: 'x', synthetic: false,
  sources: [], counts: { trackerRows: 0, records: records.length, skippedOpen: 0, emailsLinked: 0, withCopy: 0 }, records, ...over,
});

describe('building history from the Excel-era records', () => {
  it('keeps decided and withdrawn rows, leaves open ones out, and attaches reasons and compliance emails', async () => {
    const { file } = await smallHistory();
    expect(file).toMatchObject({ kind: 'clearpath-review-history', version: 1, label: 'Test tracker', synthetic: false, generatedAt: '2025-04-01T00:00:00.000Z' });
    expect(file.counts).toEqual({ trackerRows: 4, records: 3, skippedOpen: 1, emailsLinked: 1, withCopy: 2 });
    expect(file.records.map((r) => r.id)).toEqual(['2025-0102', '2025-0101', '2025-0104']); // newest decision first, undated last
    const [rejected, approved, withdrawn] = file.records;
    expect(approved).toMatchObject({ outcome: 'approved', product: 'personal_loan', channel: 'paid_social', reviewer: 'Priya Shah', dateIn: '2025-03-03', decisionDate: '2025-03-05', decisionDateFromTracker: true, rounds: 1, title: 'Spring refi carousel' });
    expect(approved.copy).toContain('8.99% to 35.99% APR');
    expect(rejected).toMatchObject({ outcome: 'rejected', notes: 'Missing the full APR range.' });
    expect(rejected.feedback).toEqual([expect.objectContaining({ from: 'Tom Becker', subject: '[2025-0102] Review feedback' })]);
    expect(rejected.feedback[0].text).toContain('representative example');
    const reasons = Object.fromEntries(rejected.reasons.map((r) => [r.reasonId, r]));
    expect(reasons['R-APR-RANGE']).toMatchObject({ quote: expect.stringMatching(/full APR range/i) });
    expect(reasons['R-EXAMPLE']).toMatchObject({ quote: expect.stringMatching(/representative example/i) });
    expect(withdrawn.outcome).toBe('withdrawn');
    expect(file.sources.map((x) => x.path.split('/').pop())).toEqual(['tracker.csv', 'emails']);
    expect(file.sources[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(parseHistoryFile(JSON.stringify(file)).records).toHaveLength(3); // a built file always passes the check
  });

  it('computes the before-numbers with the dashboard definitions', async () => {
    const { file } = await smallHistory();
    // Two decided rows: 2 and 5 business days, 1 and 2 rounds, one approved in round 1. Withdrawn rows don't count.
    expect(historyBaseline(file.records, 'Test tracker')).toEqual({
      source: 'Test tracker', decided: 2, medianBusinessDaysToDecision: 3.5, meanRounds: 1.5, firstPassApprovalRate: 0.5,
    });
    expect(historyRange(file.records)).toEqual({ from: '2025-03-05', to: '2025-03-10' });
  });

  it('leaves rows whose decision date was not in the tracker out of the timing numbers', () => {
    const b = historyBaseline([
      rec({ id: 'a', dateIn: '2025-03-03', decisionDate: '2025-03-04', rounds: 1 }),
      rec({ id: 'b', dateIn: '2025-03-03', decisionDate: '2025-03-20', rounds: 3, decisionDateFromTracker: false }),
    ], 'x');
    expect(b).toMatchObject({ decided: 1, medianBusinessDaysToDecision: 1, meanRounds: 1, firstPassApprovalRate: 1 });
    expect(historyBaseline([], 'x')).toEqual({ source: 'x', decided: 0, medianBusinessDaysToDecision: undefined, meanRounds: undefined, firstPassApprovalRate: undefined });
  });

  it('reproduces the baseline the dashboard has always shown for the demo tracker', async () => {
    const demo = resolve(__dirname, '..', '..', 'samples', 'demo');
    const { file } = await buildHistory({
      trackers: [join(demo, 'tracker.xlsx')], emailDir: join(demo, 'emails'), copyDir: join(demo, 'copy'), linksFile: join(demo, 'manual-links.csv'),
      referenceDir: REF_DIR, asOf: '2026-12-01', label: 'demo', synthetic: true,
    });
    expect(file.counts.records).toBe(2434);
    expect(historyBaseline(file.records, 'demo')).toMatchObject({ decided: 2228, medianBusinessDaysToDecision: 2, firstPassApprovalRate: 0.5 });
    expect(historyBaseline(file.records, 'demo').meanRounds).toBeCloseTo(1.5768, 4);
  }, 60_000);
});

describe('checking a history file before import', () => {
  const problem = (text: string) => { try { parseHistoryFile(text); return ''; } catch (e) { expect(e).toBeInstanceOf(HistoryFileError); return (e as Error).message; } };

  it('refuses files that are not history files', () => {
    expect(problem('{nope')).toMatch(/not valid JSON/);
    expect(problem(JSON.stringify({ kind: 'something-else' }))).toMatch(/not a ClearPath history file/);
    expect(problem(fileOf([], { version: 2 }))).toMatch(/version 2; this app reads version 1/);
    expect(problem(fileOf([], { records: 'x' }))).toMatch(/no records/);
  });

  it('names each bad record', () => {
    const msg = problem(fileOf([rec({ id: 'A' }), rec({ id: 'A' }), { ...rec({ id: 'B' }), outcome: 'maybe' }, rec({ id: 'C', decisionDate: '03/05/2025' }), { ...rec({ id: 'D' }), product: 'boat' }]));
    expect(msg).toMatch(/4 problems/);
    expect(msg).toContain('record 2 (A): duplicate ID');
    expect(msg).toContain('record 3 (B): unknown outcome "maybe"');
    expect(msg).toContain('record 4 (C): decisionDate is not a YYYY-MM-DD date');
    expect(msg).toContain('record 5 (D): unknown product');
    expect(problem(fileOf([rec({ id: '' })]))).toMatch(/record 1: no ID/);
    expect(problem(fileOf([rec()]))).toBe('');
  });
});

describe('searching past decisions', () => {
  const records = [
    rec({ id: 'P-1', product: 'personal_loan', channel: 'email', outcome: 'rejected', copy: 'The lowest rates in town, guaranteed.', reasons: [{ reasonId: 'R-SUPERLATIVE', quote: 'lowest rates', source: 'notes' }] }),
    rec({ id: 'P-2', product: 'personal_loan', channel: 'paid_social', outcome: 'approved', copy: 'Some of the lowest rates we have offered, with rates from 8.99% APR.' }),
    rec({ id: 'P-3', product: 'personal_loan', channel: 'email', outcome: 'approved_with_conditions', copy: 'Rates are lowest for borrowers with excellent credit.' }),
    rec({ id: 'C-1', product: 'credit_card', channel: 'email', outcome: 'withdrawn', copy: 'The lowest rates on balance transfers.' }),
  ];
  const ids = (q: Parameters<typeof searchHistory>[1]) => searchHistory(records, q).hits.map((h) => h.record.id);

  it('keeps a quoted phrase together and requires every other word', () => {
    expect(queryTerms('"Lowest  Rates" guaranteed')).toEqual(['lowest rates', 'guaranteed']);
    expect(ids({ text: '"lowest rates"' })).toEqual(['P-1', 'P-2', 'C-1']);
    expect(ids({ text: 'lowest rates' })).toEqual(['P-1', 'P-2', 'P-3', 'C-1']);
    expect(ids({ text: 'lowest guaranteed' })).toEqual(['P-1']);
    expect(ids({ text: 'p-3' })).toEqual(['P-3']); // the ID is searchable
  });

  it('filters by product, channel and reason, and counts outcomes before the outcome filter', () => {
    expect(ids({ text: '"lowest rates"', product: 'personal_loan' })).toEqual(['P-1', 'P-2']);
    expect(ids({ channel: 'email' })).toEqual(['P-1', 'P-3', 'C-1']);
    expect(ids({ reasonId: 'R-SUPERLATIVE' })).toEqual(['P-1']);
    const r = searchHistory(records, { text: 'lowest', outcome: 'approved' });
    expect(r.hits.map((h) => h.record.id)).toEqual(['P-2', 'P-3']); // approved with conditions counts as approved
    expect(r.counts).toEqual({ approved: 2, rejected: 1, withdrawn: 1 });
  });

  it('returns a snippet around the first term', () => {
    const [hit] = searchHistory(records, { text: '"8.99%"' }).hits;
    expect(hit.snippet).toEqual({ field: 'copy', before: 'Some of the lowest rates we have offered, with rates from ', match: '8.99%', after: ' APR.' });
    expect(searchHistory(records, {}).hits[0].snippet).toBeUndefined();
  });
});

describe('importing history into the review app', () => {
  it('lets only a compliance lead (or the demo loader) import, and replaces the baseline', async () => {
    const { file } = await smallHistory();
    const s = emptyState(`${DAY}T08:00:00.000Z`, ref);
    const before = s.baseline;
    expect(() => wf.importHistory(s, ctx(), 'u-pshah', file)).toThrow(/compliance lead/);
    expect(() => wf.importHistory(s, ctx(), 'u-jortiz', file)).toThrow();
    expect(() => wf.importHistory(s, ctx(), 'u-arivera', file)).toThrow();
    expect(s.history).toBeUndefined();
    expect(s.baseline).toBe(before);

    const c = ctx();
    wf.importHistory(s, c, 'u-mchen', file);
    expect(s.history).toEqual({
      label: 'Test tracker', synthetic: false, importedAt: c.now, importedBy: 'u-mchen', generatedAt: '2025-04-01T00:00:00.000Z', asOf: '2025-04-01',
      records: 3, from: '2025-03-05', to: '2025-03-10', sources: file.sources.map(({ path, sha256 }) => ({ path, sha256 })),
    });
    expect(s.baseline).toEqual(historyBaseline(file.records, 'Test tracker'));
    expect(s.events.at(-1)).toMatchObject({ actorId: 'u-mchen', type: 'history_imported', summary: expect.stringContaining('Imported 3 past decisions (2025-03-05 to 2025-03-10) from Test tracker') });
    // The records themselves are not copied into the review state: they live beside it.
    expect(JSON.stringify(s)).not.toContain('Lowest rate email');

    wf.importHistory(s, ctx(), wf.SYSTEM, { ...file, label: 'Demo' } as HistoryFile);
    expect(s.history).toMatchObject({ importedBy: 'system', label: 'Demo' });
    expect(wf.userById(s, wf.SYSTEM).name).toBe('Automatic');
  });
});
