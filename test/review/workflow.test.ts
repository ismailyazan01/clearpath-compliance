import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyState } from '../../src/review/demo/seed.js';
import { composeCopy, type CopySpec } from '../../src/review/demo/copy.js';
import { precheck, type Draft } from '../../src/review/precheck.js';
import { laneOf } from '../../src/review/routing.js';
import { renderTemplate, withRateChanges } from '../../src/review/rules.js';
import { rateChangeImpact } from '../../src/review/impact.js';
import { trackerCsv, evidencePack } from '../../src/review/export.js';
import * as wf from '../../src/review/workflow.js';
import { importTrackers } from '../../src/import/tracker.js';
import { tmp } from '../helpers.js';
import { human, ref } from './helpers.js';

const DAY = '2026-12-14'; // Monday
let clock = Date.parse(`${DAY}T09:00:00Z`);
const ctx = (r = ref): wf.Ctx => ({ ref: r, human, now: new Date((clock += 60_000)).toISOString() });
const fresh = () => emptyState(`${DAY}T08:00:00.000Z`, ref);

const spec = (over: Partial<CopySpec> = {}): CopySpec => ({ product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', defects: [], features: [], hidden: [], variant: 0, ...over });
const draft = (copy: string, over: Partial<Draft> = {}): Draft => ({
  title: 'Holiday carousel', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'Meta',
  landingPageUrl: 'https://www.clearpath.example/holiday', targetLaunch: '2026-12-30', copy, ...over,
});
const copyOf = (over: Partial<CopySpec> = {}) => composeCopy(spec(over), ref, DAY);
const keyOf = (s: ReturnType<typeof fresh>, id: string, crit: string) => wf.latest(wf.itemById(s, id))!.precheck.findings.find((f) => (f.criterionId ?? f.featureId) === crit)!.key;
const tickAll = (s: ReturnType<typeof fresh>, id: string, by: string) => { for (const h of human) { try { wf.setChecklist(s, ctx(), by, id, h.id, true); } catch { /* not applicable */ } } };

describe('submission', () => {
  it('requires complete intake', () => {
    const s = fresh();
    expect(() => wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf(), { landingPageUrl: '' }) })).toThrow(/landing page/i);
    expect(() => wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf(), { platform: undefined }) })).toThrow(/platform/i);
  });

  it('requires each blocking finding to be fixed or explained, and records fixes made before submitting', () => {
    const s = fresh();
    const bad = copyOf({ defects: ['PL-01'] });
    expect(() => wf.submit(s, ctx(), 'u-jortiz', { draft: draft(bad) })).toThrow(/Fix or explain/);
    const key = precheck(draft(bad), ref, DAY).findings[0].key;
    expect(() => wf.submit(s, ctx(), 'u-jortiz', { draft: draft(bad), responses: { [key]: 'ok' } })).toThrow(/10 characters/);
    const seen = precheck(draft(copyOf({ defects: ['PL-01', 'PQ-01'] })), ref, DAY).findings.map((f) => f.key);
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(bad), responses: { [key]: 'Full range is on the landing page.' }, seenBlocking: seen });
    expect(it.status).toBe('submitted');
    expect(laneOf(it)).toBe('attention');
    expect(wf.latest(it)!.fixedBeforeSubmit).toHaveLength(1);
    expect(['u-pshah', 'u-tbecker']).toContain(it.assigneeId);
    expect(it.dueBy).toBe('2026-12-17');
  });

  it('routes clean items to the fast lane and judgment calls to the standard lane', () => {
    const s = fresh();
    expect(laneOf(wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf()) }))).toBe('fast');
    expect(laneOf(wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf({ features: ['J-SUPERLATIVE'] })) }))).toBe('standard');
  });

  it('enforces who may submit for whom', () => {
    const s = fresh();
    const aff = (partnerId: string, copy: string) => draft(copy, { channel: 'affiliate', platform: undefined, partnerId, landingPageUrl: 'https://p.example/x' });
    const c = composeCopy(spec({ channel: 'affiliate', partnerName: 'LoanLantern' }), ref, DAY);
    expect(() => wf.submit(s, ctx(), 'u-amorgan', { draft: aff('p-loanlantern', c) })).toThrow(/own content/);
    expect(() => wf.submit(s, ctx(), 'u-klee', { draft: aff('p-budgetbee', c) })).toThrow(/template-only/);
    expect(() => wf.submit(s, ctx(), 'u-pshah', { draft: draft(copyOf()) })).toThrow(/Compliance users/);
    const it = wf.submit(s, ctx(), 'u-klee', { draft: aff('p-loanlantern', c) });
    expect(() => wf.submit(s, ctx(), 'u-jortiz', { itemId: it.id, draft: aff('p-loanlantern', c) })).toThrow(/requester side/);
  });
});

describe('review and approval guards', () => {
  it('runs the full loop: confirm, request changes, resubmit, approve with a full record', () => {
    const s = fresh();
    const bad = copyOf({ defects: ['PQ-01'] });
    const k = precheck(draft(bad), ref, DAY).findings[0].key;
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(bad), responses: { [k]: 'Design said this is standard wording.' } });
    const rv = it.assigneeId!;
    expect(() => wf.approve(s, ctx(), rv, it.id)).toThrow(/Decide 1/);
    wf.disposeFinding(s, ctx(), rv, it.id, k, 'confirmed');
    expect(() => wf.approve(s, ctx(), rv, it.id)).toThrow(/request changes instead/);
    wf.requestChanges(s, ctx(), rv, it.id, 'Please remove "pre-approved".');
    expect(it.status).toBe('changes_requested');
    expect(it.comments.at(-1)!.text).toContain("You're pre-approved!");
    wf.submit(s, ctx(), 'u-jortiz', { itemId: it.id, draft: draft(copyOf()), changeNote: 'Removed it.' });
    expect(it.versions).toHaveLength(2);
    expect(it.assigneeId).toBe(rv);
    expect(() => wf.approve(s, ctx(), rv, it.id)).toThrow(/human checklist/);
    tickAll(s, it.id, rv);
    wf.approve(s, ctx(), rv, it.id);
    const d = wf.currentDecision(it)!;
    expect(it.status).toBe('approved');
    expect(d).toMatchObject({ version: 2, by: rv, contentHash: it.versions[1].contentHash, referenceVersion: ref.version, expiresOn: '2027-06-14' });
    expect(evidencePack(s, it.id).events.map((e) => e.type)).toEqual(expect.arrayContaining(['submitted', 'changes_requested', 'resubmitted', 'approved']));
  });

  it('needs a reason and a note to dismiss a blocking finding, and then a second approver', () => {
    const s = fresh();
    const c = copyOf({ hidden: ['company_age'], offerType: 'product' });
    const k = precheck(draft(c, { offerType: 'product' }), ref, DAY).findings[0].key;
    const it = wf.submit(s, ctx(), 'u-lbrooks', { draft: draft(c, { offerType: 'product', channel: 'web', platform: undefined }), responses: { [k]: '"10 years" is company history.' } });
    const rv = it.assigneeId!;
    expect(() => wf.disposeFinding(s, ctx(), rv, it.id, k, 'dismissed')).toThrow(/reason/);
    expect(() => wf.disposeFinding(s, ctx(), rv, it.id, k, 'dismissed', 'false_match')).toThrow(/note/);
    wf.disposeFinding(s, ctx(), rv, it.id, k, 'dismissed', 'false_match', 'Company history, not a loan term.');
    tickAll(s, it.id, rv);
    wf.approve(s, ctx(), rv, it.id);
    expect(it.status).toBe('pending_second_approval');
    expect(() => wf.secondApprove(s, ctx(), 'u-pshah', it.id)).toThrow(/lead/);
    wf.secondApprove(s, ctx(), 'u-mchen', it.id);
    expect(it.status).toBe('approved');
    expect(wf.currentDecision(it)!.secondApproval?.by).toBe('u-mchen');
  });

  it("won't let a lead co-sign their own approval", () => {
    const s = fresh();
    const c = copyOf({ hidden: ['company_age'], offerType: 'product' });
    const d0 = draft(c, { offerType: 'product', channel: 'web', platform: undefined });
    const k = precheck(d0, ref, DAY).findings[0].key;
    const it = wf.submit(s, ctx(), 'u-lbrooks', { draft: d0, responses: { [k]: '"10 years" is company history.' } });
    wf.assign(s, ctx(), 'u-mchen', it.id, 'u-mchen');
    wf.disposeFinding(s, ctx(), 'u-mchen', it.id, k, 'dismissed', 'false_match', 'Company history.');
    tickAll(s, it.id, 'u-mchen');
    wf.approve(s, ctx(), 'u-mchen', it.id);
    expect(() => wf.secondApprove(s, ctx(), 'u-mchen', it.id)).toThrow(/different person/);
  });

  it('carries a dismissal to the next version only when the quoted text is unchanged', () => {
    const s = fresh();
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf({ features: ['J-SPEED', 'J-URGENCY'] })) });
    const rv = it.assigneeId!;
    wf.disposeFinding(s, ctx(), rv, it.id, keyOf(s, it.id, 'J-SPEED'), 'dismissed', 'acceptable_in_context');
    wf.disposeFinding(s, ctx(), rv, it.id, keyOf(s, it.id, 'J-URGENCY'), 'confirmed');
    wf.requestChanges(s, ctx(), rv, it.id, '');
    const v2 = copyOf({ features: ['J-SPEED'] });
    wf.submit(s, ctx(), 'u-jortiz', { itemId: it.id, draft: draft(v2) });
    const d = wf.latest(it)!.review.dispositions;
    expect(Object.values(d)).toEqual([expect.objectContaining({ status: 'dismissed', carriedFrom: 1 })]);
    wf.requestChanges(s, ctx(), rv, it.id, 'One more thing.');
    wf.submit(s, ctx(), 'u-jortiz', { itemId: it.id, draft: draft(v2.replace('Get a decision in minutes.', 'Get a decision fast.')) });
    expect(wf.latest(it)!.review.dispositions).toEqual({});
  });

  it('blocks approval while escalated or not cleared', () => {
    const s = fresh();
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf({ features: ['J-TESTIMONIAL'] })) });
    const rv = it.assigneeId!;
    wf.disposeFinding(s, ctx(), rv, it.id, keyOf(s, it.id, 'J-TESTIMONIAL'), 'dismissed', 'acceptable_in_context');
    tickAll(s, it.id, rv);
    wf.escalate(s, ctx(), rv, it.id, 'legal', 'Release on file?');
    expect(() => wf.approve(s, ctx(), rv, it.id)).toThrow(/escalated/);
    expect(() => wf.resolveEscalation(s, ctx(), rv, it.id, 'cleared', 'ok')).toThrow(/Only legal/);
    wf.resolveEscalation(s, ctx(), 'u-arivera', it.id, 'not_cleared', 'No release on file.');
    expect(() => wf.approve(s, ctx(), rv, it.id)).toThrow(/did not clear/);
  });

  it('only accepts reviewer-added quotes that are in the copy', () => {
    const s = fresh();
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf({ hidden: ['rephrased_guarantee'] })) });
    const rv = it.assigneeId!;
    expect(() => wf.addFinding(s, ctx(), rv, it.id, 'R-BANNED', 'Implies a guarantee.', 'Your loan is guaranteed.')).toThrow(/word for word/);
    wf.addFinding(s, ctx(), rv, it.id, 'R-BANNED', 'Implies a guarantee.', 'your loan is a sure thing.');
    tickAll(s, it.id, rv);
    expect(() => wf.approve(s, ctx(), rv, it.id)).toThrow(/you added/);
  });
});

describe('templates, rate changes and exports', () => {
  const tplDraft = (s: ReturnType<typeof fresh>, fields: Record<string, string>, edit = (x: string) => x) => {
    const t = s.templates.find((x) => x.id === 'TPL-PL-AFF-01')!;
    return { draft: draft(edit(renderTemplate(t, fields)), { channel: 'affiliate', platform: undefined, partnerId: 'p-budgetbee', landingPageUrl: 'https://budgetbee.example/a' }), templateId: t.id, templateFields: fields };
  };
  const fields = { partner_name: 'BudgetBee Blog', tracking_url: 'https://budgetbee.example/go/1' };

  it('approves exact template matches automatically and refuses edited template copy', () => {
    const s = fresh();
    const it = wf.submit(s, ctx(), 'u-clane', tplDraft(s, fields));
    expect(it.status).toBe('approved');
    expect(wf.currentDecision(it)).toMatchObject({ basis: 'template_match', by: wf.SYSTEM, templateId: 'TPL-PL-AFF-01' });
    expect(() => wf.submit(s, ctx(), 'u-clane', tplDraft(s, fields, (x) => x + '\nBest rates anywhere!'))).toThrow(/edited/);
    expect(() => wf.submit(s, ctx(), 'u-clane', tplDraft(s, { ...fields, partner_name: 'Rates from 5%' }))).toThrow(/cannot contain rates/);
  });

  it('finds every approved item and template a rate change affects, and makes them stale', () => {
    const s = fresh();
    const live = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf()) });
    tickAll(s, live.id, live.assigneeId!);
    wf.approve(s, ctx(), live.assigneeId!, live.id);
    wf.markLaunched(s, ctx(), 'u-jortiz', live.id, DAY);
    const change = { product: 'personal_loan' as const, effectiveFrom: '2027-01-15', aprMin: 9.49, aprMax: 35.99 };
    expect(rateChangeImpact(s, ref, { ...change, effectiveFrom: DAY }, DAY).problems.join()).toMatch(/future/);
    const impact = rateChangeImpact(s, ref, change, DAY);
    expect(impact.items.map((r) => [r.itemId, r.criteria, r.live])).toEqual([[live.id, ['PL-03'], true]]);
    expect(impact.templates.map((t) => t.templateId)).toEqual(['TPL-PL-AFF-01']);
    expect(() => wf.publishRateChange(s, ctx(), 'u-pshah', change)).toThrow(/lead/);
    wf.publishRateChange(s, ctx(), 'u-mchen', change);
    expect(live.reReview?.dueBy).toBe('2027-01-15');
    expect(() => wf.submit(s, ctx(), 'u-clane', tplDraft(s, fields))).toThrow(/out of date/);
    const after = withRateChanges(ref, s.rateChanges);
    expect(precheck(draft(copyOf()), after, '2027-01-20').findings.map((f) => f.criterionId)).toEqual(['PL-03']);
    expect(precheck(draft(copyOf()), after, '2027-01-10').findings).toEqual([]);
  });

  it('exports a tracker CSV the historical audit can import', async () => {
    const s = fresh();
    const a = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copyOf()) });
    tickAll(s, a.id, a.assigneeId!);
    wf.approve(s, ctx(), a.assigneeId!, a.id, { conditions: 'Meta placements only.' });
    const b = wf.submit(s, ctx(), 'u-klee', { draft: draft(composeCopy(spec({ channel: 'affiliate', partnerName: 'LoanLantern', product: 'personal_loan' }), ref, DAY), { channel: 'affiliate', platform: undefined, partnerId: 'p-loanlantern' }) });
    const dir = tmp();
    writeFileSync(join(dir, 'export.csv'), trackerCsv(s));
    const imp = await importTrackers([join(dir, 'export.csv')], { asOf: DAY });
    const byId = new Map(imp.items.map((i) => [i.id, i]));
    expect(byId.get(a.id)).toMatchObject({ decision: 'approved_with_conditions', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'meta', decisionDate: DAY });
    expect(byId.get(a.id)!.copyText).toBe(a.versions[0].copy);
    expect(byId.get(b.id)).toMatchObject({ decision: 'pending', channel: 'affiliate', partner: 'LoanLantern' });
  });
});

describe('comments on selected text', () => {
  it('attaches a comment to an exact range of a version, and refuses anchors that do not match', () => {
    const s = fresh();
    const copy = copyOf({ features: ['J-INSTANT'] });
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copy) });
    const rv = it.assigneeId!;
    const quote = 'Instant decision online.';
    const start = copy.indexOf(quote);
    wf.comment(s, ctx(), rv, it.id, 'Needs substantiation.', false, { version: 1, start, end: start + quote.length, quote });
    expect(it.comments.at(-1)).toMatchObject({ text: 'Needs substantiation.', anchor: { version: 1, start, end: start + quote.length, quote } });
    expect(s.events.at(-1)!.summary).toContain('on v1 "Instant decision online."');
    const bad = (a: Partial<{ version: number; start: number; end: number; quote: string }>) =>
      () => wf.comment(s, ctx(), rv, it.id, 'x', false, { version: 1, start, end: start + quote.length, quote, ...a });
    expect(bad({ quote: 'Instant approval online.' })).toThrow(/no longer matches/);
    expect(bad({ version: 2 })).toThrow(/doesn't exist/);
    expect(bad({ start: -1 })).toThrow(/outside the ad/);
    expect(bad({ end: copy.length + 5 })).toThrow(/outside the ad/);
    const sp = copy.indexOf('\n');
    expect(bad({ start: sp, end: sp + 1, quote: '\n' })).toThrow(/not just spaces/);
    expect(it.comments).toHaveLength(1);
  });

  it('lets the requester side comment on selected text too, and keeps the anchor in the evidence pack', () => {
    const s = fresh();
    const copy = copyOf();
    const it = wf.submit(s, ctx(), 'u-jortiz', { draft: draft(copy) });
    const quote = copy.slice(0, 10);
    wf.comment(s, ctx(), 'u-jortiz', it.id, 'Is this headline OK?', false, { version: 1, start: 0, end: 10, quote });
    expect(evidencePack(s, it.id).comments[0].anchor).toEqual({ version: 1, start: 0, end: 10, quote });
    expect(() => wf.comment(s, ctx(), 'u-mwebb', it.id, 'Hi', false, { version: 1, start: 0, end: 10, quote })).toThrow(/Not allowed/);
  });
});
