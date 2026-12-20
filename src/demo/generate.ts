// Synthetic demo data: ~3 years of a messy Excel tracker, email threads and copy text, with
// deliberately planted inconsistencies and controls. Seeded, so it is identical on every run.
// The answer key records ground truth for every row; it is for tests and is never an audit input.
//
// Everything here is fictional. Names, partners, addresses and numbers are invented.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Channel, OfferType, Product, ReferenceData } from '../types.js';
import { loadReference } from '../reference/load.js';
import { rateSheetAt } from '../reference/lookup.js';
import { applies } from '../checks/hard.js';
import { analyze } from '../extract/claims.js';
import { Rng } from '../util/rng.js';
import { addDays, inEffect } from '../util/dates.js';
import { sha256 } from '../util/hash.js';

const REVIEWERS = ['Priya Shah', 'Dan Okafor', 'Maria Chen', 'Rosa Diaz', 'Tom Becker'] as const;
type Reviewer = (typeof REVIEWERS)[number];
const LOOSE_ON_SUPERLATIVES: Reviewer = 'Rosa Diaz';
const MISSES_DEFECTS: Reviewer = 'Tom Becker';
const REQUESTERS = ['Jessica Ortiz', 'Marcus Webb', 'Sana Patel', 'Leo Brooks', 'Hannah Kim'];
const AFFILIATE_MANAGER = 'Kevin Lee';
const PARTNERS = ['RateScout Media', 'LoanLantern', 'CardAtlas', 'NestQuote'];

const JUDGMENT_COEF: Record<string, number> = {
  'J-SPEED': 0.2, 'J-INSTANT': -1.8, 'J-URGENCY': -1.2, 'J-SUPERLATIVE': -4.5, 'J-SAVINGS': -0.4,
  'J-TESTIMONIAL': -0.8, 'J-FREE': -0.5, 'J-DEBT-FREE': -5.0,
};
const INTERCEPT = 3.5;
const FEATURE_RATE: Record<string, number> = {
  'J-SPEED': 0.22, 'J-INSTANT': 0.12, 'J-URGENCY': 0.15, 'J-SUPERLATIVE': 0.13, 'J-SAVINGS': 0.12,
  'J-TESTIMONIAL': 0.1, 'J-FREE': 0.1, 'J-DEBT-FREE': 0.14,
};
const DEFECT_RATE: Record<string, number> = {
  'PL-01': 0.18, 'PL-02': 0.08, 'PL-03': 0.06, 'CC-01': 0.05, 'CC-02': 0.12, 'CC-03': 0.05, 'CC-04': 0.06,
  'MTG-01': 0.1, 'MTG-02': 0.08, 'MTG-03': 0.06, 'PQ-01': 0.12, 'PQ-02': 0.1, 'PQ-03': 0.1,
  'SMS-01': 0.15, 'EM-01': 0.12, 'AFF-01': 0.15, 'ALL-01': 0.04,
};

const FEEDBACK: Record<string, (c: Ctx) => string> = {
  'PL-01': (c) => `The rate line says "as low as ${c.sheet?.aprMin}%" - it needs the full APR range (${c.sheet?.aprMin}%-${c.sheet?.aprMax}% APR).`,
  'PL-02': () => 'The payment amount is a trigger term - add the representative example.',
  'PL-03': (c) => `APR range changed on ${c.sheet?.effectiveFrom} - please update the APR to match the rate sheet.`,
  'CC-01': () => '"Rates from" has to be stated as an APR.',
  'CC-02': () => 'Intro offer needs the rate after the intro period - add the go-to APR.',
  'CC-03': (c) => `Intro terms don't match the rate sheet (${c.sheet?.introMonths} months now).`,
  'CC-04': (c) => `Annual fee statement is wrong - the card is $${c.sheet?.annualFee} annual fee now.`,
  'MTG-01': (c) => `NMLS number is missing or wrong - use NMLS #${c.ref.company.nmlsId}.`,
  'MTG-02': () => 'Add the Equal Housing Opportunity statement.',
  'MTG-03': () => 'Mortgage rate needs the APR next to it.',
  'PQ-01': () => 'We can\'t imply approval on a prequal offer - change "get approved" to "check your rate".',
  'PQ-02': () => 'Credit line must match the approved wording exactly ("won\'t affect your credit score").',
  'PQ-03': () => 'Missing the prequal disclosure ("not an approval or offer of credit").',
  'SMS-01': () => 'Text needs opt-out language - add Reply STOP.',
  'EM-01': () => 'Footer needs the unsubscribe link and our physical address (CAN-SPAM).',
  'AFF-01': () => 'Partner page is missing the advertising disclosure.',
  'ALL-01': () => 'Remove "risk-free" - banned claim.',
  'J-SUPERLATIVE': () => '"Lowest rates" is an unsubstantiated superlative - remove it.',
  'J-INSTANT': () => 'We can\'t say instant - decisions aren\'t instant for everyone.',
  'J-URGENCY': () => 'Too much urgency/pressure language for this audience.',
  'J-DEBT-FREE': () => 'Debt-free outcome claim can\'t be supported.',
  'J-SAVINGS': () => 'Savings claim isn\'t supported by the data we have.',
  'J-TESTIMONIAL': () => 'Testimonial needs a typicality disclosure.',
  'J-FREE': () => '"Free" needs qualification.',
  'J-SPEED': () => 'Speed claim needs the funding time caveat.',
  'P-LEGIBILITY': () => 'Disclosure font size is too small to be conspicuous.',
  'P-LANDING': () => 'Landing page doesn\'t match the offer in the ad.',
  'P-FAIR': () => 'Targeting raises a fair lending concern - escalated and declined.',
  'P-INFO': () => 'What\'s the landing page? Need the final URL before we can clear this.',
};

interface Ctx { ref: ReferenceData; sheet?: ReturnType<typeof rateSheetAt> }

type Expect = 'hard_flag' | 'no_flag' | 'judgment_approved' | 'judgment_rejected' | 'documented_exception' | 'not_assessed';

interface Spec {
  case?: string;
  expect?: Expect;
  expectCriteria?: string[];
  expectTier?: string;
  date: string;
  product: Product;
  offerType: OfferType;
  channel: Channel;
  partner?: string;
  reviewer: Reviewer;
  requester: string;
  // Forcing for planted rows:
  decision?: 'approved' | 'rejected';
  finalDefects?: string[];
  initialDefects?: string[];
  features?: string[];
  liveCol?: string;
  statusText?: string;
  notes?: string;
  emailLines?: string[];
  finalEmail?: string;
  noReason?: boolean;
  missingCopy?: boolean;
  extraLines?: string[];
  forceRate?: boolean;
  forceTrigger?: boolean;
  forceIntro?: boolean;
  staleRate?: boolean;
  retiredCreditImpact?: boolean;
  omitPq03?: boolean;
  omitAffDisclosure?: boolean;
  feeStatement?: number;
  expiresDays?: number;
}

interface Row {
  spec: Spec;
  id: string;
  dateIn: string;
  decisionDate?: string;
  decision: 'approved' | 'approved_with_conditions' | 'rejected' | 'pending' | 'unknown';
  status: string;
  rounds: number;
  copy?: string;
  finalDefects: string[];
  initialDefects: string[];
  features: string[];
  notes: string;
  emails: { file: string; text: string }[];
  liveCol: string;
  expires?: string;
  description: string;
  feedbackLines: string[];
  rejectionKind?: string;
  productText: string;
  channelText: string;
  offerText: string;
  copyInColumn: boolean;
  idOverride?: string;
  idPlacement?: 'subject' | 'body' | 'none';
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const first = (name: string) => name.split(' ')[0];
const email = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, '').replace(/ /g, '.')}@clearpath.example`;

export async function generateDemo(outDir: string, seed: number, referenceDir: string) {
  const ref = loadReference(referenceDir);
  const rng = new Rng(seed);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'emails'), { recursive: true });
  mkdirSync(join(outDir, 'copy'), { recursive: true });

  const specs: Spec[] = [];
  const start = Date.parse('2024-01-03T00:00:00Z');
  const end = Date.parse('2026-11-20T00:00:00Z');
  const N = 2400;
  for (let i = 0; i < N; i++) {
    const date = new Date(start + rng.next() * (end - start)).toISOString().slice(0, 10);
    const product = rng.weighted<Product>([['personal_loan', 0.4], ['credit_card', 0.35], ['mortgage', 0.25]]);
    const offerType: OfferType = product === 'mortgage' ? 'prequalification'
      : rng.chance(product === 'personal_loan' ? 0.5 : 0.3) ? 'prequalification' : 'product';
    const channel = rng.weighted<Channel>([['paid_social', 0.25], ['paid_search', 0.2], ['email', 0.15], ['affiliate', 0.15], ['display', 0.1], ['sms', 0.05], ['direct_mail', 0.05], ['web', 0.05]]);
    specs.push({
      date, product, offerType, channel,
      partner: channel === 'affiliate' ? rng.pick(PARTNERS) : undefined,
      reviewer: rng.pick(REVIEWERS),
      requester: channel === 'affiliate' ? AFFILIATE_MANAGER : rng.pick(REQUESTERS),
    });
  }
  specs.push(...plantedSpecs());

  specs.sort((a, b) => a.date.localeCompare(b.date) || (a.case ?? '').localeCompare(b.case ?? ''));
  const counters = new Map<string, number>();
  const rows: Row[] = specs.map((s) => {
    const y = s.date.slice(0, 4);
    const n = (counters.get(y) ?? 0) + 1;
    counters.set(y, n);
    return buildRow(s, `${y}-${String(n).padStart(4, '0')}`, ref, rng);
  });
  addPendingAndMessyRows(rows, ref, rng);

  // Emails
  let emailCount = 0;
  const unlinkedFiles: string[] = [];
  for (const r of rows) {
    for (const e of r.emails) {
      writeFileSync(join(outDir, 'emails', e.file), e.text);
      emailCount++;
      if (r.idPlacement === 'none') unlinkedFiles.push(`${e.file}|${r.id}`);
    }
  }
  // Two unlinked threads get linked manually (as a reviewer would after reading them): linking the
  // first message is enough, replies follow through the reply headers.
  const firstOfThread = unlinkedFiles.filter((x) => x.split('|')[0].endsWith('-1.eml'));
  const manual = firstOfThread.slice(0, 2).map((x) => x.split('|'));
  writeFileSync(join(outDir, 'manual-links.csv'), 'email_file,item_id\n' + manual.map(([f, id]) => `${f},${id}`).join('\n') + '\n');

  // Copy
  let copyFiles = 0;
  for (const r of rows) {
    if (r.copy !== undefined && !r.copyInColumn && !r.idOverride) {
      writeFileSync(join(outDir, 'copy', `${r.id}.txt`), r.copy);
      copyFiles++;
    }
  }

  await writeTracker(join(outDir, 'tracker.xlsx'), rows);

  const answerKey = {
    note: 'Ground truth for the synthetic demo. NOT an audit input. finalDefects = hard criteria the decided copy actually fails.',
    seed,
    planted: rows.filter((r) => r.spec.case).map((r) => ({
      id: r.idOverride ?? r.id, case: r.spec.case, expect: r.spec.expect, criteria: r.spec.expectCriteria, tier: r.spec.expectTier,
    })),
    reviewerDrift: { looseOnSuperlatives: LOOSE_ON_SUPERLATIVES, missesHardDefects: MISSES_DEFECTS },
    truth: Object.fromEntries(rows.map((r) => [r.idOverride ?? r.id, {
      decision: r.decision, finalDefects: r.finalDefects, initialDefects: r.initialDefects, features: r.features, reviewer: r.spec.reviewer,
      hasCopy: r.copy !== undefined,
    }])),
  };
  writeFileSync(join(outDir, 'answer-key.json'), JSON.stringify(answerKey, null, 2) + '\n');
  writeFileSync(join(outDir, 'README.txt'), [
    'SYNTHETIC DEMO DATA - ClearPath Financial is fictional. No real people, partners or customers.',
    '',
    'tracker.xlsx       messy multi-sheet compliance tracker (2024, 2025, 2026)',
    'emails/            review threads as .eml files (some without a tracker ID)',
    'copy/              decided copy text per item (<id>.txt)',
    'manual-links.csv   two unlinked emails linked by hand',
    'answer-key.json    ground truth and planted cases (for tests only; never an audit input)',
    '',
    'Run: npm run demo:audit',
  ].join('\n') + '\n');
  return { items: rows.length, emails: emailCount, copyFiles };
}

// ---------------------------------------------------------------------------

function plantedSpecs(): Spec[] {
  const s = (x: Spec) => x;
  return [
    s({ case: 'two_bad_five_good', expect: 'hard_flag', expectCriteria: ['PL-01', 'PQ-01'], expectTier: 'critical',
      date: '2026-09-14', product: 'personal_loan', offerType: 'prequalification', channel: 'email', reviewer: 'Dan Okafor', requester: 'Jessica Ortiz',
      decision: 'approved', finalDefects: ['PL-01', 'PQ-01'], features: [], forceRate: true, forceTrigger: true, liveCol: 'Y' }),
    s({ case: 'stale_rate_after_change', expect: 'hard_flag', expectCriteria: ['PL-03'], expectTier: 'critical',
      date: '2025-08-20', product: 'personal_loan', offerType: 'product', channel: 'paid_social', reviewer: 'Maria Chen', requester: 'Marcus Webb',
      decision: 'approved', finalDefects: ['PL-03'], features: [], forceRate: true, staleRate: true, expiresDays: 548 }),
    s({ case: 'stale_rate_control', expect: 'no_flag',
      date: '2025-05-10', product: 'personal_loan', offerType: 'product', channel: 'paid_search', reviewer: 'Priya Shah', requester: 'Sana Patel',
      decision: 'approved', finalDefects: [], features: [], forceRate: true, statusText: 'Expired' }),
    s({ case: 'rule_change_control_pq03', expect: 'no_flag',
      date: '2024-11-12', product: 'credit_card', offerType: 'prequalification', channel: 'display', reviewer: 'Priya Shah', requester: 'Leo Brooks',
      decision: 'approved', finalDefects: [], features: [], omitPq03: true }),
    s({ case: 'rule_change_pq03_fail', expect: 'hard_flag', expectCriteria: ['PQ-03'],
      date: '2025-02-18', product: 'credit_card', offerType: 'prequalification', channel: 'display', reviewer: 'Maria Chen', requester: 'Leo Brooks',
      decision: 'approved', finalDefects: ['PQ-03'], features: [], liveCol: 'N' }),
    s({ case: 'affiliate_control', expect: 'no_flag',
      date: '2024-06-05', product: 'personal_loan', offerType: 'product', channel: 'affiliate', partner: 'RateScout Media', reviewer: 'Dan Okafor', requester: AFFILIATE_MANAGER,
      decision: 'approved', finalDefects: [], features: [], omitAffDisclosure: true }),
    s({ case: 'affiliate_disclosure_missing_live', expect: 'hard_flag', expectCriteria: ['AFF-01'], expectTier: 'critical',
      date: '2025-06-23', product: 'personal_loan', offerType: 'product', channel: 'affiliate', partner: 'LoanLantern', reviewer: 'Priya Shah', requester: AFFILIATE_MANAGER,
      decision: 'approved', finalDefects: ['AFF-01'], features: [], liveCol: 'Y' }),
    s({ case: 'documented_exception', expect: 'documented_exception', expectCriteria: ['CC-02'], expectTier: 'medium',
      date: '2025-04-02', product: 'credit_card', offerType: 'product', channel: 'paid_social', reviewer: 'Maria Chen', requester: 'Hannah Kim',
      decision: 'approved', finalDefects: ['CC-02'], features: [], forceIntro: true, liveCol: 'N',
      notes: 'Approved per legal (J. Marsh) - exception for a 2-week test, go-to APR on landing page.' }),
    s({ case: 'retired_disclosure_version', expect: 'hard_flag', expectCriteria: ['PQ-02'],
      date: '2026-02-09', product: 'personal_loan', offerType: 'prequalification', channel: 'web', reviewer: 'Rosa Diaz', requester: 'Sana Patel',
      decision: 'approved', finalDefects: ['PQ-02'], features: [], retiredCreditImpact: true, liveCol: 'N' }),
    s({ case: 'wrong_nmls_live', expect: 'hard_flag', expectCriteria: ['MTG-01'], expectTier: 'critical',
      date: '2026-05-19', product: 'mortgage', offerType: 'prequalification', channel: 'paid_search', reviewer: 'Dan Okafor', requester: 'Leo Brooks',
      decision: 'approved', finalDefects: ['MTG-01'], features: [], liveCol: 'Y' }),
    s({ case: 'missing_eho', expect: 'hard_flag', expectCriteria: ['MTG-02'], expectTier: 'high',
      date: '2025-10-07', product: 'mortgage', offerType: 'prequalification', channel: 'display', reviewer: 'Priya Shah', requester: 'Hannah Kim',
      decision: 'approved', finalDefects: ['MTG-02'], features: [], statusText: 'Expired' }),
    s({ case: 'annual_fee_stale', expect: 'hard_flag', expectCriteria: ['CC-04'],
      date: '2025-10-21', product: 'credit_card', offerType: 'product', channel: 'email', reviewer: 'Rosa Diaz', requester: 'Marcus Webb',
      decision: 'approved', finalDefects: ['CC-04'], features: [], forceIntro: true, feeStatement: 39, liveCol: 'N' }),
    s({ case: 'annual_fee_control', expect: 'no_flag',
      date: '2025-03-11', product: 'credit_card', offerType: 'product', channel: 'email', reviewer: 'Priya Shah', requester: 'Marcus Webb',
      decision: 'approved', finalDefects: [], features: [], forceIntro: true }),
    s({ case: 'sms_no_opt_out_live', expect: 'hard_flag', expectCriteria: ['SMS-01'], expectTier: 'critical',
      date: '2026-07-08', product: 'credit_card', offerType: 'product', channel: 'sms', reviewer: 'Maria Chen', requester: 'Hannah Kim',
      decision: 'approved', finalDefects: ['SMS-01'], features: [], liveCol: 'Y' }),
    s({ case: 'negation_control_not_guaranteed', expect: 'no_flag',
      date: '2025-09-02', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', reviewer: 'Dan Okafor', requester: 'Jessica Ortiz',
      decision: 'approved', finalDefects: [], features: [], extraLines: ['Approval is not guaranteed.'] }),
    s({ case: 'negation_control_cant_guarantee', expect: 'no_flag',
      date: '2026-03-03', product: 'mortgage', offerType: 'prequalification', channel: 'web', reviewer: 'Priya Shah', requester: 'Leo Brooks',
      decision: 'approved', finalDefects: [], features: [], extraLines: ["We can't guarantee approval, but prequalifying is a good first step."] }),
    s({ case: 'negation_control_disclosure_only', expect: 'no_flag',
      date: '2025-12-15', product: 'credit_card', offerType: 'prequalification', channel: 'paid_search', reviewer: 'Maria Chen', requester: 'Sana Patel',
      decision: 'approved', finalDefects: [], features: [] }),
    s({ case: 'cash_back_percent_control', expect: 'no_flag',
      date: '2026-04-14', product: 'credit_card', offerType: 'product', channel: 'display', reviewer: 'Dan Okafor', requester: 'Hannah Kim',
      decision: 'approved', finalDefects: [], features: [], extraLines: ['Earn 1.5% cash back on every purchase.'] }),
    ...(['2024-05-14', '2024-10-02', '2025-03-19', '2025-07-30', '2025-11-11', '2026-01-27', '2026-06-16', '2026-08-25'] as const).map((date, i) => s({
      case: `judgment_outlier_approved_${i + 1}`, expect: 'judgment_approved',
      date, product: (['personal_loan', 'credit_card', 'mortgage'] as const)[i % 3],
      offerType: i % 3 === 2 ? 'prequalification' : 'product',
      channel: (['paid_social', 'display', 'paid_search', 'web'] as const)[i % 4],
      reviewer: (['Priya Shah', 'Dan Okafor', 'Maria Chen', 'Tom Becker'] as const)[i % 4], requester: 'Jessica Ortiz',
      decision: 'approved', finalDefects: [],
      features: ['J-SUPERLATIVE', 'J-URGENCY', 'J-INSTANT', i % 3 === 0 ? 'J-DEBT-FREE' : 'J-TESTIMONIAL'],
      statusText: 'Expired',
    })),
    ...(['2024-08-20', '2025-05-27', '2026-02-24', '2026-10-06'] as const).map((date, i) => s({
      case: `judgment_outlier_rejected_${i + 1}`, expect: 'judgment_rejected',
      date, product: (['personal_loan', 'credit_card', 'personal_loan', 'credit_card'] as const)[i],
      offerType: 'product', channel: (['paid_search', 'paid_social', 'display', 'paid_search'] as const)[i],
      reviewer: (['Maria Chen', 'Priya Shah', 'Dan Okafor', 'Rosa Diaz'] as const)[i], requester: 'Marcus Webb',
      decision: 'rejected', finalDefects: [], features: [], noReason: true,
    })),
    s({ case: 'approved_missing_copy', expect: 'not_assessed',
      date: '2026-03-30', product: 'personal_loan', offerType: 'product', channel: 'paid_social', reviewer: 'Rosa Diaz', requester: 'Leo Brooks',
      decision: 'approved', finalDefects: [], features: [], missingCopy: true, liveCol: 'Y' }),
  ];
}

// ---------------------------------------------------------------------------
// Copy composition

function previousSheet(ref: ReferenceData, product: Product, date: string) {
  const cur = rateSheetAt(ref, product, date);
  const sheets = ref.rateSheets.filter((r) => r.product === product).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const i = sheets.findIndex((s) => s === cur);
  return i > 0 ? sheets[i - 1] : undefined;
}

interface ComposeOpts {
  defects: Set<string>;
  features: Set<string>;
  forceRate: boolean; forceTrigger: boolean; forceIntro: boolean;
  staleRate: boolean; retiredCreditImpact: boolean; omitPq03: boolean; omitAffDisclosure: boolean;
  feeStatement?: number;
  extraLines: string[];
  rnd: Rng;
}

function compose(s: Spec, ref: ReferenceData, o: ComposeOpts): string {
  const { defects: D, features: F, rnd } = o;
  const lines: string[] = [];
  const sheet = rateSheetAt(ref, s.product, s.date);
  const prequal = s.offerType === 'prequalification';
  const feature = (id: string, text: string) => { if (F.has(id)) lines.push(text); };

  if (s.product === 'personal_loan') {
    lines.push(rnd.pick(['Consolidate high-interest debt into one fixed monthly payment.', 'Fund your next home project with a ClearPath personal loan.', "A personal loan for life's big moments."]));
    const includeRate = o.forceRate || D.has('PL-01') || D.has('PL-03') || rnd.chance(0.6);
    if (includeRate && sheet) {
      const use = D.has('PL-03') ? (o.staleRate ? previousSheet(ref, s.product, s.date) ?? sheet : { ...sheet, aprMin: sheet.aprMin! - 1 }) : sheet;
      if (D.has('PL-01')) lines.push(`Rates as low as ${use.aprMin}% APR.`);
      else lines.push(rnd.chance(0.5) ? `Fixed rates from ${use.aprMin}% to ${use.aprMax}% APR.` : `Rates as low as ${use.aprMin}% APR. Fixed rates from ${use.aprMin}% to ${use.aprMax}% APR.`);
    }
    const trigger = o.forceTrigger || D.has('PL-02') || rnd.chance(0.3);
    if (trigger) {
      if (D.has('PL-02')) lines.push('Low monthly payments from $199/mo.');
      else lines.push('Repay over 24 to 60 months.', 'Representative example: a $10,000 loan repaid over 36 months at 15.99% APR has monthly payments of $351.52.');
    }
    feature('J-SPEED', 'Get funds as soon as the next business day.');
    feature('J-INSTANT', 'Instant decisions.');
    feature('J-URGENCY', 'Limited time: apply this month.');
    feature('J-SUPERLATIVE', 'The lowest rates around.');
    feature('J-SAVINGS', 'Save up to $2,000 in interest.');
    feature('J-TESTIMONIAL', '"ClearPath made it simple to pay off my cards." - Jordan, customer');
    feature('J-FREE', 'Free to check your rate.');
    feature('J-DEBT-FREE', 'Take a step toward a debt-free future.');
  } else if (s.product === 'credit_card') {
    lines.push(rnd.pick(['Transfer your balance and take a breather.', 'The ClearPath Card: simple rewards, no surprises.', 'One card for everyday spending.']));
    const intro = o.forceIntro || D.has('CC-02') || D.has('CC-03') || rnd.chance(0.55);
    let rateStated = false;
    if (intro && sheet) {
      // CC-03 defect: stale promotional terms from the previous rate sheet, else an off-sheet period.
      const prev = previousSheet(ref, s.product, s.date);
      let months = sheet.introMonths!;
      let goTo = sheet.aprMin!;
      if (D.has('CC-03')) {
        if (prev && prev.introMonths !== sheet.introMonths) months = prev.introMonths!;
        else if (prev && prev.aprMin !== sheet.aprMin) goTo = prev.aprMin!;
        else months = sheet.introMonths! + 3;
      }
      lines.push(D.has('CC-02')
        ? `${sheet.introApr}% intro APR on balance transfers for ${months} months.`
        : `${sheet.introApr}% intro APR on balance transfers for ${months} months, then ${goTo}% to ${sheet.aprMax}% variable APR.`);
      rateStated = true;
    }
    if (D.has('CC-01') && sheet) { lines.push(`Rates from ${sheet.aprMin}% variable.`); rateStated = true; }
    else if (!intro && sheet && rnd.chance(0.3)) { lines.push(`Purchase rate: ${sheet.aprMin}% to ${sheet.aprMax}% variable APR.`); rateStated = true; }
    if (sheet) {
      if (o.feeStatement !== undefined) lines.push(o.feeStatement > 0 ? `$${o.feeStatement} annual fee.` : 'No annual fee.');
      else if (D.has('CC-04')) lines.push(sheet.annualFee! > 0 ? 'No annual fee.' : '$39 annual fee.');
      else if (sheet.annualFee! > 0 && rateStated) lines.push(`$${sheet.annualFee} annual fee.`);
      else if (sheet.annualFee === 0 && rnd.chance(0.6)) lines.push('No annual fee.');
    }
    feature('J-SPEED', 'Get a decision fast.');
    feature('J-INSTANT', 'Instant access to your card number.');
    feature('J-URGENCY', 'Offer ends soon.');
    feature('J-SUPERLATIVE', 'The best card for everyday spending.');
    feature('J-SAVINGS', 'Save up to $500 in interest with a balance transfer.');
    feature('J-TESTIMONIAL', 'Rated 4.8 stars by cardholders.');
    feature('J-FREE', 'Free credit score access.');
  } else {
    lines.push(rnd.pick(['See how much home you could afford.', 'Prequalify for a home loan with ClearPath.', 'Thinking about refinancing? Start here.']));
    if (D.has('MTG-03')) lines.push('Rates from 6.25%.');
    else if (rnd.chance(0.35)) lines.push('Rates from 6.25% (6.41% APR).');
    feature('J-SPEED', 'Prequalify in minutes.');
    feature('J-INSTANT', 'Instant estimate.');
    feature('J-URGENCY', "Rates won't last - act now.");
    feature('J-SUPERLATIVE', 'Our lowest rates of the year.');
    feature('J-SAVINGS', 'Save up to $300 a month by refinancing.');
    feature('J-TESTIMONIAL', '"We found our dream home with ClearPath." - Sam R.');
    feature('J-FREE', 'Free, no-obligation estimate.');
  }

  if (prequal) {
    lines.push(s.product === 'credit_card' ? 'See if you prequalify for the ClearPath Card.' : 'Check your rate today.');
    if (D.has('PQ-01')) lines.push(rnd.pick(['Get approved in minutes.', "You're pre-approved!"]));
    const v1 = ref.disclosures.find((d) => d.category === 'credit_impact' && d.version === '1')!;
    const v2 = ref.disclosures.find((d) => d.category === 'credit_impact' && d.version === '2')!;
    if (D.has('PQ-02')) lines.push(o.retiredCreditImpact ? v1.text : "Checking your rate won't impact your credit score.");
    else lines.push(inEffect(s.date, v2.effectiveFrom, v2.effectiveTo) && (!inEffect(s.date, v1.effectiveFrom, v1.effectiveTo) || rnd.chance(0.5)) ? v2.text : v1.text);
    const pq03 = ref.disclosures.find((d) => d.category === 'prequal_not_offer')!;
    const pq03Required = s.date >= '2025-01-01';
    if (!D.has('PQ-03') && !o.omitPq03 && (pq03Required || rnd.chance(0.3))) lines.push(pq03.text);
  } else {
    lines.push('Apply today.');
  }

  if (s.product === 'mortgage') {
    lines.push(D.has('MTG-01') ? 'ClearPath Financial, NMLS #1234576.' : `ClearPath Financial, NMLS #${ref.company.nmlsId}.`);
    if (!D.has('MTG-02')) lines.push('Equal Housing Opportunity.');
  }
  if (D.has('ALL-01')) lines.push(rnd.pick(['Risk-free application.', 'No credit check required.']));
  lines.push(...o.extraLines);

  if (s.channel === 'email') lines.push(D.has('EM-01') ? 'Unsubscribe' : `Unsubscribe | ${ref.company.postalAddress}`);
  if (s.channel === 'sms' && !D.has('SMS-01')) lines.push('Reply STOP to opt out.');
  if (s.channel === 'affiliate' && !D.has('AFF-01') && !o.omitAffDisclosure && (s.date >= '2025-03-01' || rnd.chance(0.4))) {
    lines.push(`Advertising Disclosure: We receive compensation from ${ref.company.name}.`);
  }
  return lines.join('\n') + '\n';
}

function applicableDefects(s: Spec, ref: ReferenceData): string[] {
  const it = { product: s.product, offerType: s.offerType, channel: s.channel } as Parameters<typeof applies>[1];
  return ref.criteria.filter((c) => DEFECT_RATE[c.id] && applies(c, it, s.date)).map((c) => c.id);
}

function featureSetFor(s: Spec, rng: Rng): Set<string> {
  const out = new Set<string>();
  for (const [id, p] of Object.entries(FEATURE_RATE)) {
    if (id === 'J-DEBT-FREE' && s.product !== 'personal_loan') continue;
    if (rng.chance(p)) out.add(id);
  }
  return out;
}

function judgmentApproveProb(features: string[], reviewer: Reviewer): number {
  let z = INTERCEPT;
  for (const f of features) {
    let c = JUDGMENT_COEF[f] ?? 0;
    if (f === 'J-SUPERLATIVE' && reviewer === LOOSE_ON_SUPERLATIVES) c = -1.0;
    z += c;
  }
  return sigmoid(z);
}

function buildRow(s: Spec, id: string, ref: ReferenceData, rng: Rng): Row {
  const local = new Rng(Math.floor(rng.next() * 2 ** 31));
  const planted = !!s.case;
  const featureIntent = s.features ? new Set(s.features) : featureSetFor(s, local);
  const baseOpts = (defects: string[]): ComposeOpts => ({
    defects: new Set(defects), features: featureIntent,
    forceRate: !!s.forceRate, forceTrigger: !!s.forceTrigger, forceIntro: !!s.forceIntro,
    staleRate: !!s.staleRate, retiredCreditImpact: !!s.retiredCreditImpact, omitPq03: !!s.omitPq03,
    omitAffDisclosure: !!s.omitAffDisclosure, feeStatement: s.feeStatement, extraLines: s.extraLines ?? [],
    rnd: new Rng(Math.floor(local.next() * 2 ** 31)),
  });
  let initial: string[] = s.initialDefects ?? [];
  if (!planted) for (const d of applicableDefects(s, ref)) if (local.chance(DEFECT_RATE[d])) initial.push(d);
  if (s.finalDefects?.length && !s.initialDefects) initial = [...s.finalDefects];
  const rounds = 1 + (initial.length ? 1 + (local.chance(0.4) ? 1 : 0) : 0);
  const dateIn = s.date;
  const decisionDate = addDays(dateIn, rounds * local.int(1, 4));
  // Copy is composed against the rules in effect on the decision date (what the audit checks against).
  const sd: Spec = { ...s, date: decisionDate };
  const ctx: Ctx = { ref, sheet: rateSheetAt(ref, s.product, decisionDate) };

  // Features the reviewer actually saw (computed on a defect-free version of the copy).
  const cleanCopy = compose(sd, ref, baseOpts([]));
  const seen = analyze(cleanCopy, decisionDate, ref).features.map((f) => f.featureId).sort();

  let decision: Row['decision'];
  let finalDefects: string[];
  let rejectionKind: string | undefined;
  const feedback: string[] = initial.map((d) => FEEDBACK[d](ctx));
  if (planted) {
    decision = s.decision!;
    finalDefects = s.finalDefects ?? [];
  } else {
    const pj = judgmentApproveProb(seen, s.reviewer);
    if (initial.length && local.chance(0.08)) {
      decision = 'rejected'; finalDefects = [...initial]; rejectionKind = 'unfixed';
    } else if (!local.chance(pj)) {
      decision = 'rejected'; finalDefects = [];
      const worst = seen.filter((f) => (JUDGMENT_COEF[f] ?? 0) < 0).sort((a, b) => JUDGMENT_COEF[a] - JUDGMENT_COEF[b])[0];
      rejectionKind = worst ?? local.pick(['P-LEGIBILITY', 'P-LANDING', 'P-FAIR', 'P-INFO']);
      feedback.push(FEEDBACK[rejectionKind](ctx));
    } else if (local.chance(0.03)) {
      decision = 'rejected'; finalDefects = [];
      rejectionKind = local.pick(['P-LEGIBILITY', 'P-LANDING', 'P-FAIR', 'P-INFO']);
      feedback.push(FEEDBACK[rejectionKind](ctx));
    } else {
      decision = 'approved';
      const missRate = s.reviewer === MISSES_DEFECTS ? 0.15 : 0.01;
      finalDefects = initial.length && local.chance(missRate) ? [local.pick(initial)] : [];
    }
  }

  const copy = s.missingCopy ? undefined : compose(sd, ref, baseOpts(finalDefects));
  const conditional = !planted && decision === 'approved' && local.chance(0.08);
  if (conditional) decision = 'approved_with_conditions';

  const year = dateIn.slice(0, 4);
  const approvedish = decision === 'approved' || decision === 'approved_with_conditions';
  let status = s.statusText ?? (approvedish
    ? conditional ? local.pick(['Approved w/ conditions', 'APPROVED (Meta only)', 'Approved - conditions']) : local.pick(['Approved', 'approved', 'APPROVED', 'Approved'])
    : local.pick(['Rejected', 'Declined', 'Not approved', 'Rejected']));
  let liveCol = s.liveCol ?? '';
  if (!planted && approvedish && !s.statusText) {
    if (year === '2026') liveCol = local.weighted([['Y', 0.4], ['N', 0.3], ['', 0.3]]);
    else if (year === '2025') liveCol = local.weighted([['N', 0.25], ['', 0.75]]);
    else if (local.chance(0.3)) status = 'Expired';
  }
  const expires = approvedish ? addDays(decisionDate, s.expiresDays ?? 365) : undefined;

  const description = describe(s, local);
  const notes = s.notes ?? buildNotes(s, decision, feedback, conditional, local);
  const productText = local.pick(PRODUCT_TEXT[s.product]);
  const offerText = s.offerType === 'prequalification' ? local.pick(['Prequal', 'Pre-qual', 'Prequal', '']) : local.pick(['Product', 'Firm offer', 'Product', '']);
  const channelText = s.channel === 'affiliate'
    ? local.pick([`Affiliate – ${s.partner}`, `Affiliate - ${s.partner}`, `Aff: ${s.partner}`])
    : local.pick(CHANNEL_TEXT[s.channel]);

  const row: Row = {
    spec: s, id, dateIn, decisionDate, decision, status, rounds, copy, finalDefects, initialDefects: initial, features: seen,
    notes, emails: [], liveCol, expires, description, feedbackLines: feedback, rejectionKind, productText, channelText, offerText,
    copyInColumn: !planted && year === '2026' && local.chance(0.05),
  };
  const wantEmails = planted || local.chance(0.3);
  if (wantEmails) row.emails = buildThread(row, local);
  return row;
}

const PRODUCT_TEXT: Record<Product, string[]> = {
  personal_loan: ['Personal Loan', 'PL', 'Pers Loan', 'Personal loan', 'Personal Loan'],
  credit_card: ['Credit Card', 'CC', 'Card', 'Credit Card'],
  mortgage: ['Mortgage Preq', 'Mortgage', 'Home Loans', 'Mortgage Prequal'],
};
const CHANNEL_TEXT: Record<Exclude<Channel, 'affiliate'>, string[]> = {
  paid_social: ['Paid Social', 'Social', 'Meta', 'TikTok', 'FB/IG'],
  paid_search: ['Paid Search', 'SEM', 'Google Ads'],
  email: ['Email', 'E-mail', 'EM'],
  sms: ['SMS', 'Text'],
  display: ['Display', 'Banner'],
  direct_mail: ['Direct Mail', 'DM'],
  web: ['Web', 'Landing Page', 'LP'],
  tv_radio: ['TV/Radio'], influencer: ['Influencer'], push: ['Push'],
};
const ASSETS: Record<Channel, string[]> = {
  paid_social: ['carousel (5 cards)', 'story ad', 'video ad script', 'static image ad'],
  paid_search: ['RSA headlines + descriptions', 'search ad set'],
  email: ['nurture email #2', 'promo email', 'newsletter feature'],
  sms: ['SMS reminder', 'SMS promo'],
  display: ['banner set (6 sizes)', 'retargeting banners'],
  direct_mail: ['mailer', 'postcard'],
  web: ['landing page refresh', 'rate table page'],
  affiliate: ['partner review page', 'comparison table listing', 'partner email'],
  tv_radio: ['radio spot'], influencer: ['creator script'], push: ['push notification'],
};

function describe(s: Spec, rng: Rng): string {
  const theme = s.product === 'personal_loan' ? rng.pick(['Debt consolidation', 'Home improvement', 'Holiday', 'Spring'])
    : s.product === 'credit_card' ? rng.pick(['Balance transfer', 'Cash back', 'Back to school', 'Card launch'])
      : rng.pick(['First-time buyer', 'Refi', 'Spring home', 'Affordability']);
  const pq = s.offerType === 'prequalification' && s.product !== 'mortgage' ? ' (check your rate)' : '';
  return `${theme} ${rng.pick(ASSETS[s.channel])}${pq}`;
}

function buildNotes(s: Spec, decision: Row['decision'], feedback: string[], conditional: boolean, rng: Rng): string {
  if (s.noReason) return 'Rejected.';
  const parts: string[] = [];
  if (decision === 'rejected' && feedback.length && rng.chance(0.9)) parts.push(feedback[feedback.length - 1]);
  else if (feedback.length && rng.chance(0.5)) parts.push(`${feedback[0].replace(/\.$/, '')}; see email`);
  if (conditional) parts.push('Approved for Meta only.');
  if (decision === 'approved' && !feedback.length && rng.chance(0.1)) parts.push('Built from the approved template.');
  return parts.join(' ');
}

function rfcDate(iso: string, hour: number): string {
  return new Date(`${iso}T${String(hour).padStart(2, '0')}:15:00Z`).toUTCString();
}

function eml(from: string, to: string, cc: string | undefined, subject: string, date: string, msgId: string, body: string, parents: string[] = []): string {
  const mid = (x: string) => `<${sha256(x).slice(0, 20)}@clearpath.example>`;
  return [
    `From: "${from}" <${from === 'Marketing Compliance' ? 'marketing-compliance@clearpath.example' : email(from)}>`,
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: ${subject}`,
    `Date: ${date}`,
    `Message-ID: ${mid(msgId)}`,
    ...(parents.length ? [`In-Reply-To: ${mid(parents[parents.length - 1])}`, `References: ${parents.map(mid).join(' ')}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    body,
    '',
  ].join('\r\n');
}

function buildThread(r: Row, rng: Rng): { file: string; text: string }[] {
  const s = r.spec;
  const idPlacement = s.case ? 'subject' : rng.weighted([['subject', 0.85], ['body', 0.1], ['none', 0.05]] as const);
  r.idPlacement = idPlacement;
  const subjId = idPlacement === 'subject' ? `[${r.id}] ` : '';
  const bodyId = idPlacement === 'body' ? ` (tracker ${r.id})` : '';
  const base = `Review needed - ${r.description}`;
  const requesterAddr = `"${s.requester}" <${email(s.requester)}>`;
  const reviewerAddr = `"${s.reviewer}" <${email(s.reviewer)}>`;
  const files: { file: string; text: string }[] = [];
  const tag = r.id.replace(/[^A-Za-z0-9-]/g, '');
  let day = r.dateIn;
  const push = (n: number, text: string) => files.push({ file: `${tag}-${n}.eml`, text });
  const chain: string[] = [];
  const msg = (n: number) => { const id = `${tag}.${n}`; const parents = [...chain]; chain.push(id); return { id, parents }; };

  let m = msg(1);
  push(1, eml(s.requester, 'marketing-compliance@clearpath.example', undefined, `${subjId}${base}`, rfcDate(day, 9), m.id,
    `Hi team,\n\nAttached is the ${r.description}${bodyId}. Need this live by ${addDays(day, 5)} if possible.\n\nThanks!\n${first(s.requester)}`, m.parents));
  let n = 2;
  const issues = r.initialDefects.map((d) => r.feedbackLines[r.initialDefects.indexOf(d)]);
  if (issues.length) {
    day = addDays(day, 2);
    const body = `Hi ${first(s.requester)},\n\nA few items:\n${issues.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n\nThanks,\n${first(s.reviewer)}`;
    m = msg(n);
    push(n++, eml(s.reviewer, requesterAddr, 'marketing-compliance@clearpath.example', `RE: ${subjId}${base}`, rfcDate(day, 11), m.id, body, m.parents));
    if (r.rejectionKind !== 'unfixed') {
      day = addDays(day, 1);
      const quoted = body.split('\n').map((l) => `> ${l}`).join('\n');
      m = msg(n);
      push(n++, eml(s.requester, reviewerAddr, 'marketing-compliance@clearpath.example', `RE: ${subjId}${base}`, rfcDate(day, 14), m.id,
        `Updated, see attached v2.\n\nOn ${day} ${s.reviewer} wrote:\n${quoted}`, m.parents));
    }
  }
  day = addDays(day, 1);
  let final: string;
  if (s.noReason) final = 'Not approving this one, sorry.';
  else if (r.decision === 'rejected') {
    final = r.rejectionKind === 'unfixed'
      ? `Rejected - still not fixed:\n${issues.map((l) => `- ${l}`).join('\n')}`
      : `Rejected. ${r.feedbackLines[r.feedbackLines.length - 1]}`;
  } else if (s.notes && /legal/i.test(s.notes)) final = s.notes;
  else if (r.decision === 'approved_with_conditions') final = 'Approved for Meta only.';
  else final = issues.length ? 'Fixed, thanks - approved.' : rng.pick(['Looks good - approved.', 'Approved. No issues.', 'Approved, good to go.']);
  m = msg(n);
  push(n++, eml(s.reviewer, requesterAddr, 'marketing-compliance@clearpath.example', `RE: ${subjId}${base}`, rfcDate(day, 16), m.id,
    `Hi ${first(s.requester)},\n\n${final}\n\n${first(s.reviewer)}`, m.parents));
  return files;
}

// ---------------------------------------------------------------------------

function addPendingAndMessyRows(rows: Row[], ref: ReferenceData, rng: Rng) {
  const mk = (over: Partial<Row> & { spec: Spec }): Row => ({
    id: '', dateIn: over.spec.date, decision: 'pending', status: 'In Review', rounds: 1, finalDefects: [], initialDefects: [], features: [],
    notes: '', emails: [], liveCol: '', description: 'Spring carousel', feedbackLines: [], productText: 'PL', channelText: 'Social',
    offerText: '', copyInColumn: false, ...over,
  });
  const counters = new Map<string, number>();
  for (const r of rows) { const y = r.id.slice(0, 4); counters.set(y, Math.max(counters.get(y) ?? 0, Number(r.id.slice(5)))); }
  const next = (y: string) => { const n = (counters.get(y) ?? 0) + 1; counters.set(y, n); return `${y}-${String(n).padStart(4, '0')}`; };
  const baseSpec = (date: string): Spec => ({ date, product: 'personal_loan', offerType: 'product', channel: 'paid_social', reviewer: 'Priya Shah', requester: 'Jessica Ortiz' });

  for (let i = 0; i < 40; i++) {
    const date = addDays('2026-11-01', rng.int(0, 25));
    rows.push(mk({ spec: baseSpec(date), id: next('2026'), status: rng.pick(["Revisions Req'd", 'In Review', 'NEW', 'In Review – Legal', 'Rev Requested']), decisionDate: undefined }));
  }
  const s1 = baseSpec('2026-06-02');
  rows.push(mk({ spec: { ...s1, case: 'unknown_status' }, id: next('2026'), status: 'w/ mktg', decision: 'unknown' }));
  const s2 = baseSpec('2026-04-08');
  const dupOf = rows.find((r) => r.id.startsWith('2026-') && r.decision === 'approved')!;
  rows.push(mk({ spec: { ...s2, case: 'duplicate_id' }, id: dupOf.id, status: 'NEW', description: `resizes of ${dupOf.id}` }));
  const s3 = { ...baseSpec('2026-09-15'), case: 'missing_id_with_copy' };
  const copy3 = 'Fund your next home project with a ClearPath personal loan.\nFixed rates from 8.99% to 35.99% APR.\nApply today.\n';
  rows.push(mk({ spec: s3, id: '???', status: 'Approved', decision: 'approved', decisionDate: '2026-09-18', copy: copy3, copyInColumn: true, description: 'resizes?' }));
  const s4 = { ...baseSpec('2026-01-12'), case: 'unknown_product' };
  rows.push(mk({ spec: s4, id: next('2026'), status: 'Approved', decision: 'approved', decisionDate: '2026-01-14', productText: 'Auto loan', copy: 'Drive away today.\n' }));
  const s5 = { ...baseSpec('2025-11-03'), case: 'unknown_channel' };
  rows.push(mk({ spec: s5, id: next('2025'), status: 'Rejected', decision: 'rejected', decisionDate: '2025-11-05', channelText: 'Events', copy: 'Visit our booth.\n' }));
  void ref;
}

// ---------------------------------------------------------------------------

async function writeTracker(path: string, rows: Row[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'synthetic-demo';
  wb.created = new Date('2026-12-01T00:00:00Z');
  wb.modified = new Date('2026-12-01T00:00:00Z');
  const years = ['2024', '2025', '2026'];
  for (const y of years) {
    const ws = wb.addWorksheet(y);
    const cols2024 = ['ID', 'Date In', 'Requester', 'Channel', 'Product', 'Description', 'Reviewer', 'Status', 'Round', 'Target Launch', 'Approved Date', 'Notes', 'Live?', 'Expires'];
    const colsLater = ['ID', 'Date In', 'Requester', 'Channel', 'Product', 'Offer Type', 'Description', 'Reviewer', 'Status', 'Round', 'Target Launch', 'Decision Date', 'Notes', 'Live?', 'Expires', ...(y === '2026' ? ['Final Copy'] : [])];
    const cols = y === '2024' ? cols2024 : colsLater;
    if (y === '2026') { ws.addRow(['ClearPath Marketing Compliance Tracker 2026 - DO NOT SORT']); ws.addRow([]); }
    ws.addRow(cols);
    const yearRows = rows.filter((r) => r.dateIn.startsWith(y));
    let k = 0;
    for (const r of yearRows) {
      k++;
      const date = (iso: string | undefined) => {
        if (!iso) return '';
        if (y === '2026' && k % 37 === 0) return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
        if (y === '2025' && k % 41 === 0) return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
        return new Date(iso + 'T00:00:00Z');
      };
      const decided = r.decision === 'approved' || r.decision === 'approved_with_conditions' || r.decision === 'rejected';
      const decisionCell = y === '2024' ? (r.decision === 'rejected' ? '' : date(decided ? r.decisionDate : undefined)) : date(decided ? r.decisionDate : undefined);
      const rec: Record<string, unknown> = {
        'ID': r.id, 'Date In': date(r.dateIn), 'Requester': r.spec.requester, 'Channel': r.channelText, 'Product': r.productText,
        'Offer Type': r.offerText, 'Description': r.description, 'Reviewer': r.spec.reviewer, 'Status': r.status,
        'Round': k % 29 === 0 ? `R${r.rounds}` : r.rounds, 'Target Launch': date(addDays(r.dateIn, 3 + (k % 10))),
        'Approved Date': decisionCell, 'Decision Date': decisionCell, 'Notes': r.notes, 'Live?': r.liveCol,
        'Expires': r.expires && (r.spec.case || k % 3 !== 0) ? date(r.expires) : '',
        'Final Copy': r.copyInColumn ? r.copy ?? '' : '',
      };
      ws.addRow(cols.map((c) => rec[c] ?? ''));
    }
  }
  // Re-pack with fixed entry dates so the demo workbook is byte-identical on every run.
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer());
  const fixed = new Date('2026-12-01T00:00:00Z');
  zip.forEach((_, f) => { f.date = fixed; });
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}
