// Deterministic claim extraction. No model is involved: every hit comes from a pattern in the
// reference data and carries the exact original text it matched.

import type { DisclosureDef, FeatureHit, ReferenceData, Span } from '../types.js';
import { inEffect } from '../util/dates.js';
import {
  findAll, normalize, normalizeForMatch, sentenceRangeAt, toSpan, within, type Match, type NormText,
} from '../util/text.js';

export interface Range { start: number; end: number }
export interface PercentHit extends Range { value: number; isRateClaim: boolean; hasAprInSentence: boolean; inIntroSentence: boolean }
export interface AprRangeHit extends Range { min: number; max: number }
export interface ValueHit extends Range { value: number }
export interface DisclosureHit extends Range { def: DisclosureDef; effective: boolean }
export interface PhraseHit extends Range { id: string; negated: boolean; exempt: boolean }

export interface TextAnalysis {
  nt: NormText;
  date: string;
  percents: PercentHit[];
  aprRanges: AprRangeHit[];
  asLowAs: ValueHit[];
  payments: Match[];
  terms: Match[];
  exampleBlocks: Range[];
  introMentions: Match[];
  promoPeriods: ValueHit[];
  gotoRates: ValueHit[];
  annualFees: ValueHit[];
  nmls: (Range & { id: string })[];
  disclosures: DisclosureHit[];
  approvals: PhraseHit[];
  banned: PhraseHit[];
  creditImpactClaims: Match[];
  smsOptOut: Match[];
  unsubscribe: Match[];
  address?: Range;
  affiliateDisclosure: Match[];
  features: FeatureHit[];
}

const NUM = '(\\d{1,2}(?:\\.\\d{1,2})?)';
const PERCENT = `(?<![\\d.])${NUM}\\s?%`;
const RANGE_A = `(?<![\\d.])${NUM}\\s?%?\\s?(?:-|to)\\s?${NUM}\\s?%\\s?(?:variable |fixed )?(?:apr|aprs|annual percentage rates?)\\b`;
const RANGE_B = `\\b(?:aprs?|annual percentage rates?)\\b[^.!?%]{0,25}?(?<![\\d.])${NUM}\\s?%\\s?(?:-|to)\\s?${NUM}\\s?%`;
const AS_LOW_AS = `\\b(?:as low as|starting at)\\s?${NUM}\\s?%`;

export function analyze(copy: string, date: string, ref: ReferenceData): TextAnalysis {
  const nt = normalize(copy);
  const t = nt.text;
  const ph = ref.phrases;

  // Disclosures first: text inside an approved disclosure is exempt from phrase rules
  // (e.g. "Prequalification is not an approval or offer of credit" must not trip the approval rule).
  const disclosures: DisclosureHit[] = [];
  for (const def of ref.disclosures) {
    const needle = normalizeForMatch(def.text);
    if (!needle) continue;
    for (let i = t.indexOf(needle); i >= 0; i = t.indexOf(needle, i + 1)) {
      disclosures.push({ def, start: i, end: i + needle.length, effective: inEffect(date, def.effectiveFrom, def.effectiveTo) });
    }
  }
  const inDisclosure = (r: Range) => disclosures.some((d) => within(r, d));

  const introMentions = findAll(t, ph.introPattern);
  const percents: PercentHit[] = findAll(t, PERCENT).map((m) => {
    const [ss, se] = sentenceRangeAt(nt, m.start);
    const ctx = t.slice(Math.max(ss, m.start - ph.rateContextWindow), Math.min(se, m.end + ph.rateContextWindow));
    const after = t.slice(m.end, Math.min(se, m.end + 15));
    const before = t.slice(Math.max(ss, m.start - 14), m.start);
    const nonRate = findAll(after, ph.nonRateContextPattern).length > 0 || /\bsave (?:up to |over )?$/.test(before);
    const isRateClaim = !nonRate && findAll(ctx, ph.rateContextPattern).length > 0;
    return {
      start: m.start, end: m.end, value: Number(m.groups[0]), isRateClaim,
      hasAprInSentence: findAll(t, ph.aprPattern, ss, se).length > 0,
      inIntroSentence: introMentions.some((i) => i.start >= ss && i.start < se),
    };
  });

  const aprRanges: AprRangeHit[] = [];
  for (const pat of [RANGE_A, RANGE_B]) {
    for (const m of findAll(t, pat)) {
      if (aprRanges.some((r) => r.start < m.end && m.start < r.end)) continue;
      aprRanges.push({ start: m.start, end: m.end, min: Number(m.groups[0]), max: Number(m.groups[1]) });
    }
  }
  const asLowAs = findAll(t, AS_LOW_AS).map((m) => ({ start: m.start, end: m.end, value: Number(m.groups[0]) }));

  const payments = findAll(t, ph.paymentPattern);
  const terms = findAll(t, ph.termPattern);
  const exampleBlocks: Range[] = [];
  for (const m of findAll(t, ph.exampleMarkerPattern)) {
    const end = Math.min(t.length, m.start + ph.exampleWindow);
    const win = t.slice(m.start, end);
    if (/\$\s?\d/.test(win) && findAll(win, ph.aprPattern).length > 0 && findAll(win, ph.termPattern).length > 0) {
      exampleBlocks.push({ start: m.start, end });
    }
  }

  const promoPeriods = findAll(t, ph.promoPeriodPattern).map((m) => ({ start: m.start, end: m.end, value: Number(m.groups[0] ?? m.groups[1]) }));
  const gotoRates = findAll(t, ph.gotoPattern).map((m) => ({ start: m.start, end: m.end, value: Number(m.groups[0]) }));
  const annualFees: ValueHit[] = [
    ...findAll(t, ph.annualFeePatterns.none).map((m) => ({ start: m.start, end: m.end, value: 0 })),
    ...findAll(t, ph.annualFeePatterns.amount).map((m) => ({ start: m.start, end: m.end, value: Number(m.groups[0] ?? m.groups[1]) })),
  ].sort((a, b) => a.start - b.start);
  const nmls = findAll(t, ph.nmlsPattern).map((m) => ({ start: m.start, end: m.end, id: m.groups[0] ?? '' }));

  const approvals: PhraseHit[] = findAll(t, ph.approvalPattern).map((m) => ({
    id: 'approval', start: m.start, end: m.end,
    exempt: inDisclosure(m), negated: isNegated(nt, m.start, m.end, ref),
  }));
  const banned: PhraseHit[] = [];
  for (const b of ph.banned) {
    for (const m of findAll(t, b.pattern)) {
      banned.push({ id: b.id, start: m.start, end: m.end, exempt: inDisclosure(m), negated: b.negatable && isNegated(nt, m.start, m.end, ref) });
    }
  }

  const company = ref.company;
  let address: Range | undefined;
  for (const needle of [normalizeForMatch(company.postalAddress), normalizeForMatch(company.postalAddress.split(',').slice(1).join(','))]) {
    const i = needle ? t.indexOf(needle) : -1;
    if (i >= 0) { address = { start: i, end: i + needle.length }; break; }
  }

  const features: FeatureHit[] = [];
  for (const f of ref.judgmentFeatures) {
    const hits = findAll(t, f.pattern).filter((m) => !inDisclosure(m));
    if (hits.length) features.push({ featureId: f.id, evidence: hits.map((h) => toSpan(nt, h.start, h.end)) });
  }

  return {
    nt, date, percents, aprRanges, asLowAs, payments, terms, exampleBlocks, introMentions, promoPeriods, gotoRates,
    annualFees, nmls, disclosures, approvals, banned,
    creditImpactClaims: findAll(t, ph.creditImpactPattern),
    smsOptOut: findAll(t, ph.smsOptOutPattern),
    unsubscribe: findAll(t, ph.unsubscribePattern),
    address,
    affiliateDisclosure: findAll(t, ph.affiliateDisclosurePattern),
    features,
  };
}

/**
 * A phrase is negated when a negation cue appears in the same clause shortly before it
 * ("approval is not guaranteed" / "we can't guarantee approval"), or it is followed by
 * "is not guaranteed". Clause boundaries (, ; : - parentheses, sentence ends) stop the search,
 * so "No hassle, get approved" is NOT treated as negated.
 */
export function isNegated(nt: NormText, start: number, end: number, ref: ReferenceData): boolean {
  const ph = ref.phrases;
  const [ss, se] = sentenceRangeAt(nt, start);
  const before = nt.text.slice(ss, start);
  const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'), before.lastIndexOf(' - '), before.lastIndexOf('('));
  const clause = cut >= 0 ? before.slice(cut + 1) : before;
  const tokens = clause.trim().split(/\s+/).filter(Boolean).slice(-ph.negationWindowTokens)
    .map((tok) => tok.replace(/[^a-z']/g, ''));
  if (tokens.some((tok) => ph.negationTokens.includes(tok))) return true;
  const after = nt.text.slice(end, Math.min(se, end + 40));
  return new RegExp(ph.negatedAfterPattern).test(after);
}

export function spanOf(a: TextAnalysis, r: Range): Span {
  return toSpan(a.nt, r.start, r.end);
}

export function sentenceSpan(a: TextAnalysis, pos: number): Span {
  const [s, e] = sentenceRangeAt(a.nt, pos);
  return toSpan(a.nt, s, e);
}
