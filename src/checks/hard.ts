// Hard checklist criteria, evaluated deterministically against the copy that was decided on,
// using the rules, rate sheet and disclosure library in effect on the decision date.
// Missing information never passes: it becomes `not_assessable` and the item goes to a human.

import type {
  CriterionDef, CriterionResult, CriterionStatus, HardCheckResult, HistoricalItem, ReferenceData, Span,
} from '../types.js';
import { inEffect } from '../util/dates.js';
import { analyze, sentenceSpan, spanOf, type Range, type TextAnalysis } from '../extract/claims.js';
import { rateSheetAt } from '../reference/lookup.js';
import { within } from '../util/text.js';

export interface CheckContext {
  a: TextAnalysis;
  item: HistoricalItem;
  criterion: CriterionDef;
  ref: ReferenceData;
  date: string;
}
export type CheckOutcome = { status: CriterionStatus; message: string; evidence: Span[] };
export type CheckFn = (ctx: CheckContext) => CheckOutcome;

const pct = (n: number) => `${n}%`;
const eq = (x: number, y: number | undefined) => y !== undefined && Math.abs(x - y) < 1e-9;
const ev = (a: TextAnalysis, rs: Range[]) => rs.map((r) => spanOf(a, r));
const sentences = (a: TextAnalysis, rs: Range[]) => {
  const seen = new Set<string>();
  const out: Span[] = [];
  for (const r of rs) {
    const s = sentenceSpan(a, r.start);
    const k = `${s.start}:${s.end}`;
    if (!seen.has(k)) { seen.add(k); out.push(s); }
  }
  return out;
};
const pass = (message: string, evidence: Span[] = []): CheckOutcome => ({ status: 'pass', message, evidence });
const fail = (message: string, evidence: Span[] = []): CheckOutcome => ({ status: 'fail', message, evidence });
const notTriggered = (message: string): CheckOutcome => ({ status: 'not_triggered', message, evidence: [] });
const notAssessable = (message: string): CheckOutcome => ({ status: 'not_assessable', message, evidence: [] });

function rateClaims(a: TextAnalysis) {
  return a.percents.filter((p) => p.isRateClaim);
}

export const CHECKS: Record<string, CheckFn> = {
  rate_requires_apr_range({ a }) {
    // The APR inside a representative example is itself a required disclosure, not a rate claim.
    const claims = rateClaims(a).filter((p) => !a.exampleBlocks.some((b) => within(p, b)));
    if (claims.length === 0) return notTriggered('No rate claim in copy.');
    if (a.aprRanges.length > 0) return pass('APR range disclosed.', ev(a, a.aprRanges));
    return fail('Rate stated without the full APR range.', sentences(a, claims));
  },

  trigger_terms_require_example({ a }) {
    const triggers = [...a.payments, ...a.terms];
    if (triggers.length === 0) return notTriggered('No payment or term trigger terms.');
    if (a.exampleBlocks.length > 0) return pass('Representative example present.', sentences(a, a.exampleBlocks));
    return fail('Payment/term trigger terms without a representative example (amount, term, APR).', sentences(a, triggers));
  },

  rates_match_sheet({ a, item, ref, date }) {
    const claims = rateClaims(a);
    if (claims.length === 0 && a.aprRanges.length === 0 && a.promoPeriods.length === 0) return notTriggered('No rates or promotional terms stated.');
    const sheet = rateSheetAt(ref, item.product!, date);
    if (!sheet) return notAssessable(`No ${item.product} rate sheet in effect on ${date}.`);
    const sheetDesc = `rate sheet effective ${sheet.effectiveFrom}: ${pct(sheet.aprMin!)}-${pct(sheet.aprMax!)} APR` +
      (sheet.introMonths !== undefined ? `, intro ${pct(sheet.introApr!)} for ${sheet.introMonths} months` : '');
    const bad: { r: Range; why: string }[] = [];
    for (const r of a.aprRanges) {
      if (!eq(r.min, sheet.aprMin) || !eq(r.max, sheet.aprMax)) bad.push({ r, why: `states ${pct(r.min)}-${pct(r.max)} APR` });
    }
    for (const r of a.asLowAs) if (!eq(r.value, sheet.aprMin)) bad.push({ r, why: `states "as low as" ${pct(r.value)}` });
    const inside = (p: Range) => [...a.aprRanges, ...a.asLowAs, ...a.gotoRates].some((x) => within(p, x));
    for (const p of claims) {
      if (inside(p)) continue;
      if (item.product === 'credit_card' && p.inIntroSentence && sheet.introApr !== undefined) {
        if (!eq(p.value, sheet.introApr) && !(p.value >= sheet.aprMin! && p.value <= sheet.aprMax!)) bad.push({ r: p, why: `intro rate ${pct(p.value)}` });
        continue;
      }
      if (sheet.aprMin !== undefined && sheet.aprMax !== undefined && (p.value < sheet.aprMin || p.value > sheet.aprMax)) {
        bad.push({ r: p, why: `rate ${pct(p.value)} outside the APR range` });
      }
    }
    if (item.product === 'credit_card') {
      for (const r of a.promoPeriods) if (sheet.introMonths !== undefined && !eq(r.value, sheet.introMonths)) bad.push({ r, why: `promo period ${r.value} months` });
      for (const r of a.gotoRates) if (!eq(r.value, sheet.aprMin)) bad.push({ r, why: `go-to rate starts at ${pct(r.value)}` });
    }
    if (bad.length) return fail(`Does not match the ${sheetDesc} (${bad.map((b) => b.why).join('; ')}).`, ev(a, bad.map((b) => b.r)));
    return pass(`Matches the ${sheetDesc}.`, ev(a, [...a.aprRanges, ...a.asLowAs]));
  },

  rate_stated_as_apr({ a }) {
    const claims = rateClaims(a);
    if (claims.length === 0) return notTriggered('No rate claim in copy.');
    const missing = claims.filter((p) => !p.hasAprInSentence);
    if (missing.length) return fail('Rate stated without an APR in the same statement.', sentences(a, missing));
    return pass('All stated rates expressed as APR.');
  },

  promo_requires_period_and_goto({ a }) {
    const promo = a.percents.filter((p) => p.inIntroSentence);
    if (promo.length === 0) return notTriggered('No introductory rate.');
    const missing: string[] = [];
    if (a.promoPeriods.length === 0) missing.push('promotional period');
    if (a.gotoRates.length === 0) missing.push('rate that applies after the promotion');
    if (missing.length) return fail(`Introductory rate without the ${missing.join(' and ')}.`, sentences(a, promo));
    return pass('Promotional period and go-to rate stated.', ev(a, [...a.promoPeriods, ...a.gotoRates]));
  },

  annual_fee_consistent({ a, item, ref, date }) {
    const triggered = rateClaims(a).length > 0;
    if (a.annualFees.length === 0 && !triggered) return notTriggered('No fee statement and no triggering terms.');
    const sheet = rateSheetAt(ref, item.product!, date);
    if (!sheet || sheet.annualFee === undefined) return notAssessable(`No annual fee on the ${item.product} rate sheet in effect on ${date}.`);
    const wrong = a.annualFees.filter((f) => !eq(f.value, sheet.annualFee));
    if (wrong.length) {
      return fail(`Annual fee statement contradicts the rate sheet ($${sheet.annualFee} effective ${sheet.effectiveFrom}).`, ev(a, wrong));
    }
    if (sheet.annualFee > 0 && triggered && a.annualFees.length === 0) {
      return fail(`Rates are stated but the $${sheet.annualFee} annual fee is not disclosed.`, sentences(a, rateClaims(a)));
    }
    if (a.annualFees.length) return pass('Annual fee statement matches the rate sheet.', ev(a, a.annualFees));
    return notTriggered('No annual fee to disclose.');
  },

  nmls_present({ a, ref }) {
    const want = ref.company.nmlsId;
    if (a.nmls.some((n) => n.id === want)) return pass(`NMLS #${want} present.`, ev(a, a.nmls.filter((n) => n.id === want)));
    if (a.nmls.length) return fail(`NMLS number does not match the company NMLS #${want}.`, ev(a, a.nmls));
    return fail(`Company NMLS #${want} missing.`);
  },

  required_disclosure({ a, criterion, ref, date }) {
    const cat = String(criterion.params?.category);
    const effectiveDefs = ref.disclosures.filter((d) => d.category === cat && inEffect(date, d.effectiveFrom, d.effectiveTo));
    if (effectiveDefs.length === 0) return notAssessable(`No approved "${cat}" disclosure in effect on ${date}.`);
    const hits = a.disclosures.filter((d) => d.def.category === cat);
    const ok = hits.filter((d) => d.effective);
    if (ok.length) return pass(`Approved disclosure present (${ok[0].def.id} v${ok[0].def.version}).`, ev(a, ok));
    if (hits.length) return fail(`Disclosure ${hits[0].def.id} v${hits[0].def.version} was not in effect on ${date}.`, ev(a, hits));
    return fail(`Required disclosure missing: "${effectiveDefs[0].text}"`);
  },

  no_approval_language({ a }) {
    const bad = a.approvals.filter((x) => !x.exempt && !x.negated);
    if (bad.length) return fail('Approval language on a prequalification offer.', sentences(a, bad));
    if (a.approvals.length) return pass('Approval wording appears only negated or inside approved disclosures.', ev(a, a.approvals));
    return notTriggered('No approval wording.');
  },

  credit_impact_uses_approved_wording({ a }) {
    if (a.creditImpactClaims.length === 0) return notTriggered('No credit-impact claim.');
    const approved = a.disclosures.filter((d) => d.def.category === 'credit_impact');
    const bad = a.creditImpactClaims.filter((c) => !approved.some((d) => d.effective && within(c, d)));
    if (bad.length === 0) return pass('Credit-impact claim uses approved wording.', ev(a, a.creditImpactClaims));
    const retired = bad.filter((c) => approved.some((d) => !d.effective && within(c, d)));
    const msg = retired.length === bad.length
      ? 'Credit-impact claim uses a disclosure version not in effect on the decision date.'
      : 'Credit-impact claim is not the approved disclosure wording.';
    return fail(msg, sentences(a, bad));
  },

  sms_opt_out({ a }) {
    return a.smsOptOut.length ? pass('Opt-out instructions present.', ev(a, a.smsOptOut)) : fail('No opt-out instructions (e.g. "Reply STOP to opt out").');
  },

  email_unsubscribe_and_address({ a }) {
    const missing: string[] = [];
    if (a.unsubscribe.length === 0) missing.push('unsubscribe mechanism');
    if (!a.address) missing.push('company postal address');
    if (missing.length) return fail(`Missing ${missing.join(' and ')}.`);
    return pass('Unsubscribe and postal address present.', ev(a, [a.unsubscribe[0], a.address!]));
  },

  affiliate_disclosure({ a }) {
    return a.affiliateDisclosure.length
      ? pass('Advertising disclosure present.', ev(a, a.affiliateDisclosure))
      : fail('No advertising / compensation disclosure.');
  },

  banned_phrases({ a }) {
    const bad = a.banned.filter((b) => !b.exempt && !b.negated);
    if (bad.length) return fail(`Banned claim: ${[...new Set(bad.map((b) => b.id))].join(', ')}.`, sentences(a, bad));
    return a.banned.length ? pass('Banned terms appear only negated or in approved disclosures.') : notTriggered('No banned terms.');
  },
};

export function applies(c: CriterionDef, item: HistoricalItem, date: string): boolean {
  const ap = c.appliesTo;
  if (ap.products && !ap.products.includes(item.product!)) return false;
  if (ap.offerTypes && !ap.offerTypes.includes(item.offerType!)) return false;
  if (ap.channels && !ap.channels.includes(item.channel!)) return false;
  return inEffect(date, c.effectiveFrom, c.effectiveTo);
}

export interface EvaluatedItem { hard: HardCheckResult; analysis?: TextAnalysis }

export function evaluateItem(item: HistoricalItem, ref: ReferenceData): EvaluatedItem {
  const empty = (reason: string): EvaluatedItem => ({
    hard: { status: 'not_assessed', notAssessedReason: reason, results: [], failedCriteria: [], passedCriteria: [] },
  });
  if (!item.decisionDate) return empty('Decision date unknown');
  if (!item.product || !item.offerType || !item.channel) return empty('Product, offer type or channel unknown');
  if (!item.copyText || !item.copyText.trim()) return empty('Copy text of the decided version unavailable');

  const date = item.decisionDate;
  const a = analyze(item.copyText, date, ref);
  const results: CriterionResult[] = ref.criteria.map((c) => {
    if (!applies(c, item, date)) {
      return { criterionId: c.id, status: 'not_applicable', message: 'Does not apply to this segment or date.', evidence: [] };
    }
    const out = CHECKS[c.check]({ a, item, criterion: c, ref, date });
    return { criterionId: c.id, ...out };
  });
  const failed = results.filter((r) => r.status === 'fail').map((r) => r.criterionId);
  const unassessable = results.filter((r) => r.status === 'not_assessable');
  const hard: HardCheckResult = {
    status: failed.length ? 'fail' : unassessable.length ? 'not_assessed' : 'pass',
    notAssessedReason: !failed.length && unassessable.length
      ? unassessable.map((r) => `${r.criterionId}: ${r.message}`).join(' ')
      : undefined,
    results,
    failedCriteria: failed,
    passedCriteria: results.filter((r) => r.status === 'pass').map((r) => r.criterionId),
  };
  return { hard, analysis: a };
}
