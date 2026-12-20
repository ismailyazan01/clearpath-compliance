// Rate-sheet change impact: before compliance publishes new product terms, find every approved
// item and template whose approved text will no longer match on the effective date.

import type { Product, ReferenceData, Span } from '../types.js';
import { evaluateItem } from '../checks/hard.js';
import { rateSheetAt } from '../reference/lookup.js';
import type { RateSheetChange, ReviewState, Submission, Template } from './model.js';
import { renderTemplate, withRateChanges } from './rules.js';

export type RateChangeInput = Pick<RateSheetChange, 'product' | 'effectiveFrom' | 'aprMin' | 'aprMax' | 'introApr' | 'introMonths' | 'annualFee'>;

export interface ImpactRow {
  itemId: string;
  title: string;
  status: Submission['status'];
  live: boolean;
  requesterId: string;
  version: number;
  criteria: string[];
  message: string;
  evidence: Span[];
}

export interface TemplateImpact { templateId: string; name: string; criteria: string[]; message: string }

export interface RateChangeImpact { proposed?: ReferenceData; problems: string[]; items: ImpactRow[]; templates: TemplateImpact[] }

const RATE_CHECKS = new Set(['rates_match_sheet', 'annual_fee_consistent']);

export function validateRateChange(ref: ReferenceData, c: RateChangeInput, today: string): string[] {
  const p: string[] = [];
  const pctOk = (x: number | undefined) => x === undefined || (Number.isFinite(x) && x >= 0 && x <= 100);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.effectiveFrom)) p.push('Effective date is required.');
  else if (c.effectiveFrom <= today) p.push('Effective date must be in the future, so live items can be updated before it.');
  if (!pctOk(c.aprMin) || !pctOk(c.aprMax) || !pctOk(c.introApr)) p.push('Rates must be between 0% and 100%.');
  if (!(c.aprMin < c.aprMax)) p.push('Minimum APR must be below maximum APR.');
  if (c.introMonths !== undefined && (!Number.isInteger(c.introMonths) || c.introMonths < 1 || c.introMonths > 60)) p.push('Intro period must be 1-60 months.');
  if (c.annualFee !== undefined && (!Number.isFinite(c.annualFee) || c.annualFee < 0)) p.push('Annual fee must be zero or more.');
  const current = rateSheetAt(ref, c.product, c.effectiveFrom || today);
  if (current && current.effectiveFrom >= c.effectiveFrom) p.push(`A rate sheet already starts on ${current.effectiveFrom}.`);
  return p;
}

function rateFailures(copy: string, product: Product, offerType: Submission['offerType'], channel: Submission['channel'], ref: ReferenceData, date: string) {
  const { hard } = evaluateItem({
    id: 'impact', idGenerated: false, source: { file: 'impact' }, raw: {}, decisionDate: date, product, offerType, offerTypeInferred: false,
    channel, statusRaw: '', decision: 'approved', live: 'unknown', emails: [], copyText: copy,
  }, ref);
  const checks = new Map(ref.criteria.map((c) => [c.id, c.check]));
  return hard.results.filter((r) => r.status === 'fail' && RATE_CHECKS.has(checks.get(r.criterionId) ?? ''));
}

export function rateChangeImpact(s: ReviewState, ref: ReferenceData, c: RateChangeInput, today: string): RateChangeImpact {
  const problems = validateRateChange(ref, c, today);
  if (problems.length) return { problems, items: [], templates: [] };
  const proposed = withRateChanges(ref, [{ id: 'proposed', ...c }]);
  const items: ImpactRow[] = [];
  for (const it of s.items) {
    if (it.product !== c.product || (it.status !== 'approved' && it.status !== 'approved_with_conditions')) continue;
    const dec = it.decisions[it.decisions.length - 1];
    if (dec?.expiresOn && dec.expiresOn <= c.effectiveFrom) continue; // expires before the change anyway
    const v = it.versions.find((x) => x.n === dec?.version);
    if (!v) continue;
    const after = rateFailures(v.copy, it.product, it.offerType, it.channel, proposed, c.effectiveFrom);
    if (!after.length) continue;
    const before = new Set(rateFailures(v.copy, it.product, it.offerType, it.channel, ref, c.effectiveFrom).map((r) => r.criterionId));
    const caused = after.filter((r) => !before.has(r.criterionId));
    if (!caused.length) continue;
    items.push({
      itemId: it.id, title: it.title, status: it.status, live: !!it.launchedAt, requesterId: it.requesterId, version: v.n,
      criteria: caused.map((r) => r.criterionId), message: caused.map((r) => r.message).join(' '), evidence: caused.flatMap((r) => r.evidence),
    });
  }
  const templates: TemplateImpact[] = [];
  for (const t of s.templates) {
    if (t.product !== c.product || t.status !== 'active') continue;
    const copy = renderTemplate(t, Object.fromEntries(t.fields.map((f) => [f.key, f.example])));
    const after = rateFailures(copy, t.product, t.offerType, t.channel, proposed, c.effectiveFrom);
    if (after.length) templates.push({ templateId: t.id, name: t.name, criteria: after.map((r) => r.criterionId), message: after.map((r) => r.message).join(' ') });
  }
  items.sort((a, b) => Number(b.live) - Number(a.live) || a.itemId.localeCompare(b.itemId));
  return { proposed, problems, items, templates };
}

export function templateById(s: ReviewState, id: string): Template | undefined {
  return s.templates.find((t) => t.id === id);
}
