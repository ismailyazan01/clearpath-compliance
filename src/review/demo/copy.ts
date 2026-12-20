// Synthetic ad copy for the demo. Each defect is a single, known change to otherwise compliant
// copy, so tests can check that the pre-check finds exactly the defects that were put in.

import type { Channel, OfferType, Product, ReferenceData } from '../../types.js';
import { rateSheetAt } from '../../reference/lookup.js';
import type { Rng } from '../../util/rng.js';

export type Defect =
  | 'PL-01' | 'PL-02' | 'PL-03' | 'CC-01' | 'CC-02' | 'CC-03' | 'CC-04' | 'MTG-01' | 'MTG-02'
  | 'PQ-01' | 'PQ-02' | 'PQ-03' | 'SMS-01' | 'EM-01' | 'AFF-01' | 'ALL-01';

/** Wording the deterministic rules can't see: a false positive (company_age trips PL-02) or real problems only a person catches. */
export type Hidden = 'company_age' | 'rephrased_guarantee';

export type FeatureId = 'J-SPEED' | 'J-INSTANT' | 'J-URGENCY' | 'J-SUPERLATIVE' | 'J-SAVINGS' | 'J-TESTIMONIAL' | 'J-FREE' | 'J-DEBT-FREE';

export interface CopySpec {
  product: Product;
  offerType: OfferType;
  channel: Channel;
  partnerName?: string;
  defects: Defect[];
  features: FeatureId[];
  hidden: Hidden[];
  variant: number;
}

const HOOKS: Record<Product, string[]> = {
  personal_loan: [
    'Consolidate high-interest debt into one fixed monthly payment.',
    'Pay off your credit cards with a ClearPath personal loan.',
    'Fund your home improvement project with a fixed-rate personal loan.',
    'One loan, one payment, a clear end date.',
  ],
  credit_card: [
    'Transfer your balance and take a break from interest.',
    'Simplify your payments with the ClearPath Balance Transfer Card.',
    'Make your next balance transfer count.',
  ],
  mortgage: [
    'See how much home you could afford.',
    'Thinking about buying? Start with a prequalification.',
    'Get a clear picture of your homebuying budget.',
  ],
};

const FEATURE_TEXT: Record<FeatureId, string> = {
  'J-SPEED': 'Get a decision in minutes.',
  'J-INSTANT': 'Instant decision online.',
  'J-URGENCY': 'Limited time offer.',
  'J-SUPERLATIVE': 'Our lowest rates of the season.',
  'J-SAVINGS': 'Save up to $2,400 in interest.',
  'J-TESTIMONIAL': '"It took the stress out of my debt." - Marisol, Ohio',
  'J-FREE': 'Free to check your rate.',
  'J-DEBT-FREE': 'Take a step toward a debt-free future.',
};

export const HIDDEN_TEXT: Record<Hidden, string> = {
  company_age: 'Trusted by borrowers for 10 years.',
  rephrased_guarantee: 'Your loan is a sure thing.',
};

/** Which defects can occur for a segment (criteria that apply to it). */
export function possibleDefects(product: Product, offerType: OfferType, channel: Channel): Defect[] {
  const d: Defect[] = ['ALL-01'];
  if (product === 'personal_loan') d.push('PL-01', 'PL-02', 'PL-03');
  if (product === 'credit_card') d.push('CC-01', 'CC-02', 'CC-03', 'CC-04');
  if (product === 'mortgage') d.push('MTG-01', 'MTG-02');
  if (offerType === 'prequalification') { d.push('PQ-01', 'PQ-03'); if (product !== 'mortgage') d.push('PQ-02'); }
  if (channel === 'sms') d.push('SMS-01');
  if (channel === 'email') d.push('EM-01');
  if (channel === 'affiliate') d.push('AFF-01');
  return d;
}

function previousSheet(ref: ReferenceData, product: Product, date: string) {
  return ref.rateSheets.filter((r) => r.product === product && r.effectiveTo !== undefined && r.effectiveTo <= date)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
}

export function composeCopy(spec: CopySpec, ref: ReferenceData, date: string): string {
  const has = (d: Defect) => spec.defects.includes(d);
  const s = rateSheetAt(ref, spec.product, date)!;
  const prev = previousSheet(ref, spec.product, date) ?? s;
  const co = ref.company;
  const parts: string[] = [];
  const hooks = HOOKS[spec.product];
  parts.push(spec.channel === 'sms' ? `${co.name.split(' ')[0]}: ${hooks[spec.variant % hooks.length]}` : hooks[spec.variant % hooks.length]);

  if (spec.product === 'personal_loan') {
    if (has('PL-01')) parts.push(`Rates as low as ${s.aprMin}% APR.`);
    else if (has('PL-03')) parts.push(`Fixed rates from ${prev.aprMin}% to ${prev.aprMax}% APR.`);
    else parts.push(`Fixed rates from ${s.aprMin}% to ${s.aprMax}% APR.`);
    if (has('PL-02')) parts.push('Payments as low as $189/month.');
  }
  if (spec.product === 'credit_card') {
    const months = has('CC-03') ? prev.introMonths : s.introMonths;
    if (has('CC-02')) parts.push(`${s.introApr}% intro APR on balance transfers. Variable APR from ${s.aprMin}% to ${s.aprMax}%.`);
    else parts.push(`${s.introApr}% intro APR on balance transfers for ${months} months, then ${s.aprMin}% to ${s.aprMax}% variable APR.`);
    if (has('CC-01')) parts.push(`Purchase rates from ${s.aprMin}%.`);
    parts.push(has('CC-04') ? '$39 annual fee.' : s.annualFee === 0 ? 'No annual fee.' : `$${s.annualFee} annual fee.`);
  }
  for (const f of spec.features) parts.push(FEATURE_TEXT[f]);
  for (const h of spec.hidden) parts.push(HIDDEN_TEXT[h]);
  if (has('ALL-01')) parts.push('No credit check required.');

  if (spec.offerType === 'prequalification') {
    if (has('PQ-01')) parts.push("You're pre-approved!");
    parts.push(spec.product === 'personal_loan' ? 'Check your rate online.' : spec.product === 'credit_card' ? 'See if you prequalify.' : 'Start your prequalification online.');
    if (spec.product !== 'mortgage') {
      parts.push(has('PQ-02') ? "Checking your rate won't hurt your credit score." : 'Checking your rate uses a soft credit inquiry, which won\'t affect your credit score.');
    }
    if (!has('PQ-03')) parts.push('Prequalification is not an approval or offer of credit.');
  } else {
    parts.push('Apply online.');
  }
  if (spec.product === 'mortgage') {
    parts.push(`${co.name} NMLS #${has('MTG-01') ? co.nmlsId.slice(0, -2) + co.nmlsId.slice(-1) + co.nmlsId.slice(-2, -1) : co.nmlsId}.`);
    if (!has('MTG-02')) parts.push('Equal Housing Opportunity.');
  }
  if (spec.channel === 'affiliate' && !has('AFF-01')) parts.push(`Advertising disclosure: ${spec.partnerName ?? 'This site'} may receive compensation from ${co.name}.`);
  if (spec.channel === 'sms' && !has('SMS-01')) parts.push('Reply STOP to opt out.');
  if (spec.channel === 'email') {
    if (!has('EM-01')) parts.push('Unsubscribe anytime.');
    parts.push(co.postalAddress);
  }
  return spec.channel === 'sms' ? parts.join(' ') : parts.join('\n');
}

export function pickFeatures(rng: Rng, p: number): FeatureId[] {
  if (!rng.chance(p)) return [];
  const all: FeatureId[] = ['J-SPEED', 'J-INSTANT', 'J-URGENCY', 'J-SUPERLATIVE', 'J-SAVINGS', 'J-TESTIMONIAL', 'J-FREE', 'J-DEBT-FREE'];
  const f = [rng.pick(all)];
  if (rng.chance(0.15)) { const g = rng.pick(all); if (!f.includes(g)) f.push(g); }
  return f;
}
