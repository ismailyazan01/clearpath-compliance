// Pre-check: runs the same deterministic engine as the historical audit on a draft, and turns
// the results into what requesters and reviewers see.
//   blocking     a hard checklist criterion failed (deterministic, quoted evidence, how to fix)
//   advisory     a judgment-call phrase reviewers decide case by case (never blocks)
//   needs_human  the rule could not be evaluated (e.g. no rate sheet): a person must check
// Nothing here can approve or clear an item. A clean pre-check only means "no automated findings".

import type { Channel, CriterionDef, CriterionResult, HistoricalItem, OfferType, Product, ReferenceData, Span } from '../types.js';
import { evaluateItem } from '../checks/hard.js';
import { rateSheetAt } from '../reference/lookup.js';
import { inEffect } from '../util/dates.js';
import { normalizeForMatch } from '../util/text.js';
import type { AutoCheck, Finding, PrecheckResult } from './model.js';

export interface Draft {
  title: string;
  description?: string;
  product?: Product;
  offerType?: OfferType;
  channel?: Channel;
  platform?: string;
  partnerId?: string;
  landingPageUrl?: string;
  targetLaunch?: string;
  copy: string;
}

export interface HumanCheckDef { id: string; title: string; citation?: string; appliesTo: { products?: Product[]; offerTypes?: OfferType[]; channels?: Channel[] } }

export const PLATFORMS: Partial<Record<Channel, string[]>> = {
  paid_social: ['Meta', 'TikTok', 'YouTube', 'Reddit', 'LinkedIn'],
  paid_search: ['Google', 'Bing'],
  display: ['Google Display', 'Programmatic'],
};

const LANDING_REQUIRED: Channel[] = ['paid_search', 'paid_social', 'display', 'affiliate', 'email', 'influencer', 'push'];

export function findingKey(id: string, evidence: Span[]): string {
  if (evidence.length === 0) return `${id}|missing`;
  return `${id}|${evidence.map((e) => normalizeForMatch(e.quote)).sort().join('||')}`;
}

/** Fields compliance needs before it can review. Missing ones block submission (the top "missing info" round trip). */
export function intakeIssues(d: Draft): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  if (!d.title.trim()) out.push({ field: 'title', message: 'Give the item a title.' });
  if (!d.product) out.push({ field: 'product', message: 'Choose the product.' });
  if (!d.offerType) out.push({ field: 'offerType', message: 'Choose whether this is a product offer or a prequalification offer.' });
  if (!d.channel) out.push({ field: 'channel', message: 'Choose the channel.' });
  if (d.channel && PLATFORMS[d.channel] && !d.platform) out.push({ field: 'platform', message: 'Choose the platform: disclosure placement rules differ by platform.' });
  if (d.channel === 'affiliate' && !d.partnerId) out.push({ field: 'partnerId', message: 'Choose the affiliate partner.' });
  if (d.channel && LANDING_REQUIRED.includes(d.channel)) {
    if (!d.landingPageUrl?.trim()) out.push({ field: 'landingPageUrl', message: 'Add the landing page URL: reviewers check that the page matches the ad.' });
    else if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(d.landingPageUrl.trim())) out.push({ field: 'landingPageUrl', message: 'Landing page must be a full https:// URL.' });
  }
  if (!d.targetLaunch) out.push({ field: 'targetLaunch', message: 'Add the target launch date.' });
  if (!d.copy.trim()) out.push({ field: 'copy', message: 'Paste the full ad text, including fine print and disclosures.' });
  return out;
}

const pct = (n?: number) => (n === undefined ? '?' : `${n}%`);

/** Monthly payment for a representative example (standard amortization). */
export function monthlyPayment(principal: number, apr: number, months: number): number {
  const r = apr / 100 / 12;
  return r === 0 ? principal / months : (principal * r) / (1 - Math.pow(1 + r, -months));
}

function disclosureText(ref: ReferenceData, category: string, date: string): string | undefined {
  return ref.disclosures.filter((d) => d.category === category && inEffect(date, d.effectiveFrom, d.effectiveTo))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0]?.text;
}

function fixFor(c: CriterionDef, r: CriterionResult, product: Product, ref: ReferenceData, date: string): { fix: string; insert?: string } {
  const sheet = rateSheetAt(ref, product, date);
  const range = sheet ? `${pct(sheet.aprMin)} to ${pct(sheet.aprMax)} APR` : 'the current APR range';
  switch (c.check) {
    case 'rate_requires_apr_range':
      return { fix: `State the full APR range wherever a rate appears: "${range}" (rate sheet effective ${sheet?.effectiveFrom ?? '?'}). "As low as" alone is not enough.`, insert: sheet ? `Fixed rates from ${pct(sheet.aprMin)} to ${pct(sheet.aprMax)} APR.` : undefined };
    case 'trigger_terms_require_example': {
      const apr = sheet ? Math.round(((sheet.aprMin! + sheet.aprMax!) / 2) * 100) / 100 : 15.99;
      const pay = monthlyPayment(10000, apr, 36).toFixed(2);
      const ex = `Representative example: a $10,000 loan repaid over 36 months at ${apr}% APR has monthly payments of $${pay}.`;
      return { fix: 'A payment amount or loan term is a trigger term: add a representative example with amount, term, APR and payment.', insert: ex };
    }
    case 'rates_match_sheet': {
      const intro = sheet?.introMonths !== undefined ? `, intro ${pct(sheet.introApr)} for ${sheet.introMonths} months` : '';
      return { fix: `Update every rate to the rate sheet in effect: ${range}${intro} (effective ${sheet?.effectiveFrom ?? '?'}).` };
    }
    case 'rate_stated_as_apr':
      return { fix: 'Express each rate as an APR in the same sentence, for example "8.99% APR".' };
    case 'promo_requires_period_and_goto': {
      const t = sheet?.introMonths !== undefined ? `${pct(sheet.introApr)} intro APR for ${sheet.introMonths} months, then ${pct(sheet.aprMin)} to ${pct(sheet.aprMax)} variable APR.` : undefined;
      return { fix: 'An introductory rate needs the promotional period and the APR that applies after it.', insert: t };
    }
    case 'annual_fee_consistent': {
      const fee = sheet?.annualFee;
      const t = fee === undefined ? undefined : fee === 0 ? 'No annual fee.' : `$${fee} annual fee.`;
      return { fix: `State the annual fee from the rate sheet in effect (${fee === undefined ? 'unknown' : `$${fee}`}).`, insert: t };
    }
    case 'nmls_present':
      return { fix: `Show the company NMLS ID exactly: NMLS #${ref.company.nmlsId}.`, insert: `${ref.company.name} NMLS #${ref.company.nmlsId}.` };
    case 'required_disclosure': {
      const t = disclosureText(ref, String(c.params?.category), date);
      return { fix: 'Add the approved disclosure, word for word (insert it from the library).', insert: t };
    }
    case 'no_approval_language':
      return { fix: 'Prequalification is not approval. Use "Check your rate" or "See if you prequalify" instead of approval wording.' };
    case 'credit_impact_uses_approved_wording': {
      const t = disclosureText(ref, 'credit_impact', date);
      return { fix: 'Credit-score statements must use the approved disclosure wording in effect today. Replace the sentence with the library text.', insert: t };
    }
    case 'sms_opt_out':
      return { fix: 'Every marketing text needs opt-out instructions.', insert: 'Reply STOP to opt out.' };
    case 'email_unsubscribe_and_address':
      return { fix: 'Commercial email needs an unsubscribe link and the company postal address.', insert: `Unsubscribe anytime. ${ref.company.postalAddress}` };
    case 'affiliate_disclosure':
      return { fix: 'Partner content must say it is advertising and that the partner is compensated.', insert: `Advertising disclosure: we may receive compensation from ${ref.company.name}.` };
    case 'banned_phrases':
      return { fix: 'Remove the banned claim. Guarantees, "risk-free", "no credit check" and similar claims are not allowed in any form.' };
    default:
      return { fix: r.message };
  }
}

function asItem(d: Draft, ruleDate: string): HistoricalItem {
  return {
    id: 'draft', idGenerated: false, source: { file: 'draft' }, raw: {}, decisionDate: ruleDate,
    product: d.product, offerType: d.offerType, offerTypeInferred: false, channel: d.channel, partner: d.partnerId,
    statusRaw: '', decision: 'pending', live: 'unknown', emails: [], copyText: d.copy,
  };
}

export function precheck(d: Draft, ref: ReferenceData, ruleDate: string): PrecheckResult {
  const base = { ruleDate, referenceVersion: ref.version, referenceSha: ref.sha256, intake: intakeIssues(d) };
  if (!d.product || !d.offerType || !d.channel || !d.copy.trim()) return { ...base, findings: [], autoChecks: [] };
  const { hard, analysis } = evaluateItem(asItem(d, ruleDate), ref);
  const criteria = new Map(ref.criteria.map((c) => [c.id, c]));
  const findings: Finding[] = [];
  const autoChecks: AutoCheck[] = [];
  for (const r of hard.results) {
    const c = criteria.get(r.criterionId)!;
    if (r.status === 'not_applicable') continue;
    if (r.status === 'pass' || r.status === 'not_triggered') {
      autoChecks.push({ criterionId: c.id, title: c.title, status: r.status, message: r.message });
      continue;
    }
    if (r.status === 'fail') {
      const { fix, insert } = fixFor(c, r, d.product, ref, ruleDate);
      findings.push({ key: findingKey(c.id, r.evidence), kind: 'blocking', criterionId: c.id, title: c.title, message: r.message, citation: c.citation, evidence: r.evidence, fix, insert });
    } else {
      findings.push({ key: findingKey(c.id, []), kind: 'needs_human', criterionId: c.id, title: c.title, message: `${r.message} A reviewer will check this by hand.`, citation: c.citation, evidence: [] });
    }
  }
  const featureTitle = new Map(ref.judgmentFeatures.map((f) => [f.id, f.title]));
  for (const h of analysis?.features ?? []) {
    findings.push({
      key: findingKey(h.featureId, h.evidence), kind: 'advisory', featureId: h.featureId, title: featureTitle.get(h.featureId) ?? h.featureId,
      message: 'A judgment call: reviewers decide this wording case by case. It does not block submission.', evidence: h.evidence,
    });
  }
  const order = { blocking: 0, needs_human: 1, advisory: 2 };
  findings.sort((a, b) => order[a.kind] - order[b.kind] || (a.criterionId ?? a.featureId ?? '').localeCompare(b.criterionId ?? b.featureId ?? ''));
  return { ...base, findings, autoChecks };
}

/** Human-only checklist items that apply to an item (the reviewer must tick each before approving). */
export function humanChecks(defs: HumanCheckDef[], d: Pick<Draft, 'product' | 'offerType' | 'channel'>): HumanCheckDef[] {
  return defs.filter((h) => {
    const ap = h.appliesTo;
    return (!ap.products || (d.product && ap.products.includes(d.product)))
      && (!ap.offerTypes || (d.offerType && ap.offerTypes.includes(d.offerType)))
      && (!ap.channels || (d.channel && ap.channels.includes(d.channel)));
  });
}

export const blocking = (p: PrecheckResult) => p.findings.filter((f) => f.kind === 'blocking');
export const advisory = (p: PrecheckResult) => p.findings.filter((f) => f.kind === 'advisory');
export const needsHuman = (p: PrecheckResult) => p.findings.filter((f) => f.kind === 'needs_human');
