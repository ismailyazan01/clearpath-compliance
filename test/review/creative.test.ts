// Creative files in the pre-check: the file's own text is checked when it is the ad text, and what a
// reader couldn't read goes to a person.
import { describe, expect, it } from 'vitest';
import { emptyState } from '../../src/review/demo/seed.js';
import { precheck, type Draft } from '../../src/review/precheck.js';
import { laneOf } from '../../src/review/routing.js';
import { editedFromFile, fileFindings, readableKind, withFileFindings } from '../../src/review/creative.js';
import type { Asset, Extraction } from '../../src/review/model.js';
import * as wf from '../../src/review/workflow.js';
import { human, ref } from './helpers.js';

const DAY = '2026-12-14';
let clock = Date.parse(`${DAY}T09:00:00Z`);
const ctx = (): wf.Ctx => ({ ref, human, now: new Date((clock += 60_000)).toISOString() });

const CLEAN = [
  'Consolidate high-interest debt into one fixed monthly payment.',
  'Fixed rates from 8.99% to 35.99% APR.',
  'Check your rate online.',
  "Checking your rate uses a soft credit inquiry, which won't affect your credit score.",
  'Prequalification is not an approval or offer of credit.',
].join('\n');
const draft = (copy: string): Draft => ({
  title: 'Holiday mailer', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'Meta',
  landingPageUrl: 'https://www.clearpath.example/holiday', targetLaunch: '2026-12-30', copy,
});
const extraction = (text: string, notes: Extraction['notes'] = []): Extraction => ({ kind: 'pdf', reader: 'pdf.js test', pages: 1, text, lines: [], notes });
const asset = (text: string, notes: Extraction['notes'] = [], name = 'mailer.pdf'): Asset => ({ name, bytes: 1000, sha256: `${name.length}`.padEnd(64, 'a'), extraction: extraction(text, notes) });
const check = (copy: string, assets: Asset[], source?: string) => withFileFindings(precheck(draft(copy), ref, DAY), draft(copy), assets, source, ref);
const fileOnly = (copy: string, assets: Asset[], source?: string) => check(copy, assets, source).findings.filter((f) => f.source);

describe('which files are read', () => {
  it('reads PDFs and saved web pages or HTML emails', () => {
    expect(['ad.pdf', 'AD.PDF', 'page.html', 'email.htm', 'page.xhtml', 'banner.png', 'spot.mp4', 'deck.pptx'].map((n) => readableKind(n) ?? '-')).toEqual(['pdf', 'pdf', 'html', 'html', 'html', '-', '-', '-']);
    expect(readableKind('download', 'application/pdf')).toBe('pdf');
  });
});

describe("checking a file's own text", () => {
  it('adds nothing when the ad text is the file text, or no file text was used', () => {
    const a = asset(`${CLEAN}\nYou're pre-approved!`);
    expect(fileOnly(`${CLEAN}\nYou're pre-approved!`, [a], a.sha256)).toEqual([]);
    expect(fileOnly(CLEAN, [a])).toEqual([]); // not used as the ad text: read for the reviewer, not checked
  });

  it("finds a claim deleted from the ad text but still in the file, and it can't be fixed by editing the text", () => {
    const a = asset(`${CLEAN}\nYou're pre-approved!`);
    const [f] = fileOnly(CLEAN, [a], a.sha256);
    expect(f).toMatchObject({
      kind: 'blocking', criterionId: 'PQ-01', source: { sha256: a.sha256, name: 'mailer.pdf' },
      message: "The file still says this, though the ad text doesn't.", insert: undefined,
      fix: expect.stringMatching(/^Change the file itself/),
    });
    expect(f.key.startsWith(`file|${a.sha256.slice(0, 16)}|PQ-01|`)).toBe(true);
    expect(f.evidence[0].quote).toMatch(/pre-approved/i);
    expect(editedFromFile(CLEAN, a)).toBe(true);
    expect(editedFromFile(`${CLEAN}\nYou're pre-approved!\n`, a)).toBe(false);
  });

  it('finds a disclosure added to the ad text but missing from the file', () => {
    const a = asset(CLEAN.replace('\nPrequalification is not an approval or offer of credit.', ''));
    const found = fileOnly(CLEAN, [a], a.sha256);
    expect(found.map((f) => [f.kind, f.criterionId])).toEqual([['blocking', 'PQ-03']]);
    expect(found[0].message).toMatch(/^The file doesn't have this, though the ad text does\./);
  });

  it('keeps file findings after the ad text\'s own, kind by kind', () => {
    const a = asset(`${CLEAN}\nYou're pre-approved!\nThe lowest rates in town.`);
    const pc = check(`${CLEAN.replace('Fixed rates from 8.99% to 35.99% APR.', 'Rates as low as 8.99% APR.')}`, [a], a.sha256);
    expect(pc.findings.map((f) => `${f.kind}:${f.criterionId ?? f.featureId}${f.source ? ' (file)' : ''}`)).toEqual([
      'blocking:PL-01', 'blocking:PQ-01 (file)', 'advisory:J-SUPERLATIVE (file)',
    ]);
  });

  it('turns what a reader could not read into one needs-a-person finding per file', () => {
    const a = asset(CLEAN, [
      { kind: 'no_text_layer', person: true, message: 'Page 2 has no text layer.' },
      { kind: 'images', person: false, message: 'Page 1 has 1 image.' },
    ]);
    const b = asset(CLEAN, [{ kind: 'images', person: false, message: 'Not read: 2 images.' }], 'page.html');
    const found = fileFindings(draft(CLEAN), [a, b], undefined, [], ref, DAY);
    expect(found).toEqual([{
      key: `file|${a.sha256.slice(0, 16)}|not-read`, kind: 'needs_human', title: "Part of mailer.pdf wasn't read",
      message: 'Page 2 has no text layer. Until a person has checked, the ad text may not be everything the file says.',
      evidence: [], source: { sha256: a.sha256, name: 'mailer.pdf' },
    }]);
  });
});

describe('submitting with text read from a file', () => {
  const fresh = () => emptyState(`${DAY}T08:00:00.000Z`, ref);

  it('records the file the text came from, requires the file findings to be fixed or explained, and says the text was changed', () => {
    const s = fresh();
    const a = asset(`${CLEAN}\nYou're pre-approved!`);
    const input = { draft: draft(CLEAN), assets: [a], copySource: a.sha256 };
    expect(() => wf.submit(s, ctx(), 'u-jortiz', input)).toThrow(/Fix or explain each blocking finding before submitting \(PQ-01\)/);
    const key = check(CLEAN, [a], a.sha256).findings.find((f) => f.source)!.key;
    const it = wf.submit(s, ctx(), 'u-jortiz', { ...input, responses: { [key]: 'The new file is printing now; it says "Check your rate".' } });
    const v = wf.latest(it)!;
    expect(v.copySource).toBe(a.sha256);
    expect(v.assets[0].extraction?.text).toContain("You're pre-approved!");
    expect(v.responses[key]).toBeDefined();
    expect(laneOf(it)).toBe('attention');
    expect(s.events.find((e) => e.type === 'submitted')!.summary).toMatch(/ad text read from mailer\.pdf, then changed by the requester$/);
  });

  it('puts an item whose file was not fully read in front of a person, who must decide it before approving', () => {
    const s = fresh();
    const a = asset(CLEAN, [{ kind: 'no_text_layer', person: true, message: 'Page 2 has no text layer.' }]);
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(CLEAN), assets: [a], copySource: a.sha256 });
    expect(laneOf(it)).toBe('attention');
    expect(s.events.find((e) => e.type === 'submitted')!.summary).toMatch(/ad text read from mailer\.pdf$/);
    expect(wf.approvalBlockers(s, ctx(), it)[0]).toMatch(/Decide 1 blocking\/needs-a-person finding/);
  });

  it('refuses text marked as read from a file that is not attached', () => {
    expect(() => wf.submit(fresh(), ctx(), 'u-jortiz', { draft: draft(CLEAN), assets: [], copySource: 'f'.repeat(64) })).toThrow(/not attached/);
  });

  it('keeps the file the text came from with a saved draft', () => {
    const s = fresh();
    const a = asset(CLEAN);
    const it = wf.saveDraft(s, ctx(), 'u-jortiz', { draft: draft(CLEAN), assets: [a], copySource: a.sha256 });
    expect(it.draft?.copySource).toBe(a.sha256);
    expect(wf.saveDraft(s, ctx(), 'u-jortiz', { itemId: it.id, draft: draft(CLEAN), assets: [], copySource: a.sha256 }).draft?.copySource).toBeUndefined();
  });
});
