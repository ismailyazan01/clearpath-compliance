// Deterministic demo data: about nine weeks of activity, simulated by calling the real workflow
// actions with a simulated clock, so every record is something the product itself could have
// produced. Everything is synthetic: ClearPath Financial and all people and partners are fictional.

import type { Channel, OfferType, Product, ReferenceData } from '../../types.js';
import { Rng } from '../../util/rng.js';
import { DEFAULT_SETTINGS, type Baseline, type Partner, type ReviewState, type Submission, type Template, type User } from '../model.js';
import { blocking, precheck, type Draft, type HumanCheckDef } from '../precheck.js';
import { renderTemplate } from '../rules.js';
import { addBusinessDays, addCalendarDays, businessDate, businessHour, businessTime } from '../time.js';
import * as wf from '../workflow.js';
import { composeCopy, possibleDefects, pickFeatures, type CopySpec, type Defect, type FeatureId, type Hidden } from './copy.js';
import { SAMPLE_MAILER } from './sample-extraction.js';
import { withFileFindings } from '../creative.js';

export const USERS: User[] = [
  { id: 'u-jortiz', name: 'Jessica Ortiz', role: 'requester', title: 'Paid social manager' },
  { id: 'u-mwebb', name: 'Marcus Webb', role: 'requester', title: 'Email & CRM marketing' },
  { id: 'u-spatel', name: 'Sana Patel', role: 'requester', title: 'Paid search lead' },
  { id: 'u-lbrooks', name: 'Leo Brooks', role: 'requester', title: 'Web & landing pages' },
  { id: 'u-hkim', name: 'Hannah Kim', role: 'requester', title: 'Direct mail & SMS' },
  { id: 'u-klee', name: 'Kevin Lee', role: 'affiliate_manager', title: 'Affiliate manager' },
  { id: 'u-amorgan', name: 'Ava Morgan', role: 'partner', title: 'RateScout Media (tier 1 partner)', partnerId: 'p-ratescout' },
  { id: 'u-bcarter', name: 'Ben Carter', role: 'partner', title: 'NestQuote (tier 1 partner)', partnerId: 'p-nestquote' },
  { id: 'u-clane', name: 'Chris Lane', role: 'partner', title: 'BudgetBee Blog (template-only partner)', partnerId: 'p-budgetbee' },
  { id: 'u-pshah', name: 'Priya Shah', role: 'reviewer', title: 'Compliance reviewer', skills: ['personal_loan', 'credit_card'] },
  { id: 'u-rdiaz', name: 'Rosa Diaz', role: 'reviewer', title: 'Compliance reviewer', skills: ['credit_card', 'mortgage'] },
  { id: 'u-tbecker', name: 'Tom Becker', role: 'reviewer', title: 'Compliance reviewer', skills: ['personal_loan', 'mortgage'] },
  { id: 'u-mchen', name: 'Maria Chen', role: 'lead', title: 'Compliance marketing manager', skills: ['personal_loan', 'credit_card', 'mortgage'] },
  { id: 'u-dokafor', name: 'Dan Okafor', role: 'lead', title: 'Senior compliance reviewer', skills: ['personal_loan', 'credit_card', 'mortgage'] },
  { id: 'u-arivera', name: 'Alex Rivera', role: 'legal', title: 'Associate general counsel' },
];

export const PARTNERS: Partner[] = [
  { id: 'p-ratescout', name: 'RateScout Media', tier: 1, managerId: 'u-klee', domain: 'ratescout.example' },
  { id: 'p-nestquote', name: 'NestQuote', tier: 1, managerId: 'u-klee', domain: 'nestquote.example' },
  { id: 'p-loanlantern', name: 'LoanLantern', tier: 2, managerId: 'u-klee', domain: 'loanlantern.example' },
  { id: 'p-cardatlas', name: 'CardAtlas', tier: 2, managerId: 'u-klee', domain: 'cardatlas.example' },
  { id: 'p-budgetbee', name: 'BudgetBee Blog', tier: 3, managerId: 'u-klee', domain: 'budgetbee.example' },
  { id: 'p-creditcompass', name: 'CreditCompass', tier: 3, managerId: 'u-klee', domain: 'creditcompass.example' },
  { id: 'p-homehub', name: 'HomeHub Daily', tier: 3, managerId: 'u-klee', domain: 'homehub.example' },
];

const PARTNER_PRODUCTS: Record<string, Product[]> = {
  'p-ratescout': ['personal_loan', 'credit_card'], 'p-nestquote': ['mortgage'], 'p-loanlantern': ['personal_loan'],
  'p-cardatlas': ['credit_card'], 'p-budgetbee': ['personal_loan'], 'p-creditcompass': ['credit_card'], 'p-homehub': ['mortgage'],
};

const TEAM: Record<string, { channel: Channel; platforms?: string[] }> = {
  'u-jortiz': { channel: 'paid_social', platforms: ['Meta', 'TikTok', 'YouTube'] },
  'u-mwebb': { channel: 'email' },
  'u-spatel': { channel: 'paid_search', platforms: ['Google', 'Bing'] },
  'u-lbrooks': { channel: 'web' },
  'u-hkim': { channel: 'direct_mail' },
};

// {P} is replaced with the product's marketing name.
const TITLES: Record<Channel, string[]> = {
  paid_social: ['{P} carousel', 'Check-your-rate retargeting video', 'Spring refresh static ad', 'Holiday budgeting reel'],
  email: ['{P} nurture email', 'Rate check reminder email', 'Win-back email', 'Monthly newsletter offer block'],
  paid_search: ['{P} responsive search ads', 'Brand search ad refresh', 'Competitor terms ad set'],
  web: ['{P} landing page hero', 'Rates page refresh', 'Calculator page copy'],
  direct_mail: ['{P} letter drop', '{P} postcard mailer', 'Welcome kit insert'],
  sms: ['Finish-your-application SMS', 'Rate check reminder SMS'],
  affiliate: ['Partner comparison listing', 'Partner review page module', 'Partner newsletter placement', 'Partner banner set'],
  display: ['Display banner set'], tv_radio: ['Radio spot script'], influencer: ['Creator post script'], push: ['App push message'],
};

const SLUG = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function templates(ref: ReferenceData, approvedAt: string): Template[] {
  const disc = 'Advertising disclosure: {{partner_name}} may receive compensation from ClearPath Financial.';
  const pl = ref.rateSheets.find((r) => r.product === 'personal_loan' && !r.effectiveTo)!;
  const cc = ref.rateSheets.find((r) => r.product === 'credit_card' && !r.effectiveTo)!;
  const fields = [
    { key: 'partner_name', label: 'Partner name', example: 'BudgetBee Blog' },
    { key: 'tracking_url', label: 'Tracking link', example: 'https://budgetbee.example/go/clearpath' },
  ];
  const base = { approvedBy: 'u-mchen', approvedAt, referenceVersion: ref.version, status: 'active' as const, fields };
  return [
    { ...base, id: 'TPL-PL-AFF-01', name: 'Personal loan prequalification listing', product: 'personal_loan', offerType: 'prequalification', channel: 'affiliate',
      body: `Compare personal loan options from ClearPath Financial on {{partner_name}}.\nFixed rates from ${pl.aprMin}% to ${pl.aprMax}% APR.\nCheck your rate online: {{tracking_url}}\nChecking your rate uses a soft credit inquiry, which won't affect your credit score.\nPrequalification is not an approval or offer of credit.\n${disc}` },
    { ...base, id: 'TPL-CC-AFF-01', name: 'Balance transfer card listing', product: 'credit_card', offerType: 'product', channel: 'affiliate',
      body: `The ClearPath Balance Transfer Card, featured on {{partner_name}}.\n${cc.introApr}% intro APR on balance transfers for ${cc.introMonths} months, then ${cc.aprMin}% to ${cc.aprMax}% variable APR.\nNo annual fee.\nApply at {{tracking_url}}\n${disc}` },
    { ...base, id: 'TPL-MTG-AFF-01', name: 'Mortgage prequalification listing', product: 'mortgage', offerType: 'prequalification', channel: 'affiliate',
      body: `See how much home you could afford with ClearPath Financial, featured on {{partner_name}}.\nStart your prequalification: {{tracking_url}}\nPrequalification is not an approval or offer of credit.\nClearPath Financial NMLS #${ref.company.nmlsId}.\nEqual Housing Opportunity.\n${disc}` },
  ];
}

export function emptyState(now: string, ref: ReferenceData, baseline?: Baseline): ReviewState {
  return {
    schema: 1, generatedAt: now, users: USERS, partners: PARTNERS, templates: templates(ref, at(addCalendarDays(dayOf(now), -80), 10)),
    items: [], rateChanges: [], events: [], notifications: [], settings: { ...DEFAULT_SETTINGS },
    counters: { item: 0, event: 0, notification: 0, comment: 0, added: 0 }, baseline,
  };
}

// The demo company works business hours on its own clock (DEFAULT_SETTINGS.timeZone).
const TZ = DEFAULT_SETTINGS.timeZone;
const at = (day: string, hour: number, minute = 0) => businessTime(day, hour, minute, TZ);
const dayOf = (instant: string) => businessDate(instant, TZ);

const EXPLANATIONS: Partial<Record<Defect | 'company_age', string>> = {
  company_age: '"10 years" is how long ClearPath has been in business, not a loan term.',
  'PL-01': 'The full APR range is on the landing page this ad links to.',
  'PQ-02': 'This is the wording we used last quarter and it was approved then.',
  'ALL-01': 'Product team confirmed the prequalification step uses a soft pull only.',
};

const CONFIRM_FEATURE: Record<FeatureId, number> = {
  'J-SUPERLATIVE': 0.85, 'J-DEBT-FREE': 0.85, 'J-SAVINGS': 0.7, 'J-TESTIMONIAL': 0.6, 'J-INSTANT': 0.6, 'J-URGENCY': 0.45, 'J-FREE': 0.25, 'J-SPEED': 0.12,
};
/**
 * A planted difference between reviewers, so the dashboard's reviewer-consistency check has
 * something to find (the audit's demo plants the same kind of drift): Rosa Diaz asks for changes
 * to judgment-call wording less often than the rest of the team.
 */
const CONFIRM_FACTOR: Record<string, number> = { 'u-rdiaz': 0.4 };

interface Plan {
  requesterId: string;
  submitterId: string;
  partner?: Partner;
  product: Product;
  offerType: OfferType;
  channel: Channel;
  platform?: string;
  title: string;
  spec: CopySpec;
  fixBeforeSubmit: number;
  missedReason?: { reasonId: string; note: string; quote?: string };
  escalate?: boolean;
  rejectAfterRound1?: boolean;
}

export interface SeedOptions { now: string; ref: ReferenceData; human: HumanCheckDef[]; seed?: number; days?: number; baseline?: Baseline }

export function generateSeed(o: SeedOptions): ReviewState {
  const rng = new Rng(o.seed ?? 20261220);
  const s = emptyState(o.now, o.ref, o.baseline);
  const today = dayOf(o.now);
  const days = o.days ?? 63;
  const ctxAt = (now: string): wf.Ctx => ({ ref: o.ref, human: o.human, now });
  const nowMs = Date.parse(o.now);
  const before = (t: string) => Date.parse(t) < nowMs;

  // Business days in the window, oldest first.
  const businessDays: string[] = [];
  for (let d = addCalendarDays(today, -days); d < today; d = addCalendarDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) businessDays.push(d);
  }

  const plans: { day: string; hour: number; plan: Plan }[] = [];
  for (const day of businessDays) {
    const n = rng.int(4, 8);
    for (let k = 0; k < n; k++) plans.push({ day, hour: rng.int(8, 16), plan: makePlan(rng, o.ref) });
  }
  plans.sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour);

  for (const p of plans) simulate(s, rng, p.plan, at(p.day, p.hour, rng.int(0, 59)), ctxAt, before, o);
  showcase(s, o, ctxAt);

  // Events and notifications in time order; only recent notifications stay unread.
  s.events.sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  s.events.forEach((e, i) => { e.id = i + 1; });
  s.counters.event = s.events.length;
  const recent = addCalendarDays(today, -3);
  for (const nt of s.notifications) nt.read = dayOf(nt.at) < recent;
  s.notifications = s.notifications.filter((nt) => dayOf(nt.at) >= addCalendarDays(today, -14));
  s.notifications.sort((a, b) => a.at.localeCompare(b.at));
  s.notifications.forEach((nt, i) => { nt.id = i + 1; });
  s.counters.notification = s.notifications.length;
  return s;
}

function makePlan(rng: Rng, ref: ReferenceData): Plan {
  const affiliate = rng.chance(0.3);
  let requesterId: string, submitterId: string, partner: Partner | undefined, channel: Channel, platform: string | undefined, product: Product;
  if (affiliate) {
    partner = rng.weighted(PARTNERS.map((p) => [p, p.tier === 3 ? 0.6 : 1] as const));
    product = rng.pick(PARTNER_PRODUCTS[partner.id]);
    channel = 'affiliate';
    const direct = partner.tier === 1 || partner.tier === 3 ? USERS.find((u) => u.partnerId === partner!.id) : undefined;
    requesterId = submitterId = direct && rng.chance(0.7) ? direct.id : 'u-klee';
  } else {
    requesterId = submitterId = rng.pick(Object.keys(TEAM));
    const team = TEAM[requesterId];
    channel = requesterId === 'u-hkim' && rng.chance(0.4) ? 'sms' : team.channel;
    platform = team.platforms ? rng.pick(team.platforms) : undefined;
    product = rng.weighted([['personal_loan', 0.45], ['credit_card', 0.35], ['mortgage', 0.2]] as const);
  }
  const offerType: OfferType = product === 'mortgage' ? 'prequalification' : rng.chance(product === 'personal_loan' ? 0.6 : 0.3) ? 'prequalification' : 'product';
  const pool = possibleDefects(product, offerType, channel);
  const defects: Defect[] = [];
  const nDefects = rng.weighted([[0, 0.45], [1, 0.38], [2, 0.17]] as const);
  while (defects.length < nDefects) { const d = rng.pick(pool); if (!defects.includes(d)) defects.push(d); }
  const hidden: Hidden[] = [];
  if (product === 'personal_loan' && rng.chance(0.06)) hidden.push('company_age');
  let missedReason: Plan['missedReason'];
  const r = rng.next();
  if (r < 0.025) { hidden.push('rephrased_guarantee'); missedReason = { reasonId: 'R-BANNED', note: 'Implies guaranteed approval. Remove.', quote: 'Your loan is a sure thing.' }; }
  else if (r < 0.055) missedReason = { reasonId: 'R-P-LANDING-PAGE', note: 'Landing page still shows last quarter\'s APR range.' };
  else if (r < 0.075 && channel !== 'sms' && channel !== 'email') missedReason = { reasonId: 'R-P-LEGIBILITY', note: 'Disclosure is too small to read in the smallest size.' };
  const P = { personal_loan: 'Debt consolidation', credit_card: 'Balance transfer', mortgage: 'Home buying' }[product];
  const title = `${rng.pick(TITLES[channel]).replace('{P}', P)}${partner ? ` - ${partner.name}` : ''}`;
  return {
    requesterId, submitterId, partner, product, offerType, channel, platform, title,
    spec: { product, offerType, channel, partnerName: partner?.name, defects, features: pickFeatures(rng, 0.35), hidden, variant: rng.int(0, 5) },
    fixBeforeSubmit: 0.75,
    missedReason,
    escalate: rng.chance(0.04),
    rejectAfterRound1: rng.chance(0.05),
  };
}

function draftFor(plan: Plan, copy: string, day: string): Draft {
  return {
    title: plan.title, description: `${plan.title} for ${plan.product.replace('_', ' ')}.`, product: plan.product, offerType: plan.offerType,
    channel: plan.channel, platform: plan.platform, partnerId: plan.partner?.id,
    landingPageUrl: plan.partner ? `https://${plan.partner.domain}/clearpath-${SLUG(plan.title).slice(0, 24)}` : `https://www.clearpath.example/${SLUG(plan.title).slice(0, 30)}`,
    targetLaunch: addBusinessDays(day, 5 + (plan.title.length % 6)), copy,
  };
}

const reviewers = (product: Product) => USERS.filter((u) => u.role === 'reviewer' && u.skills?.includes(product));

function simulate(s: ReviewState, rng: Rng, plan: Plan, t0: string, ctxAt: (now: string) => wf.Ctx, before: (t: string) => boolean, o: SeedOptions) {
  const day0 = dayOf(t0);
  if (!before(t0)) return;
  // Template-only partners (and some tier-1 partners) use the approved library.
  const tpl = plan.partner && (plan.partner.tier === 3 || (plan.partner.tier === 1 && rng.chance(0.3)))
    ? s.templates.find((t) => t.product === plan.product && t.status === 'active') : undefined;
  if (tpl) {
    const fields = { partner_name: plan.partner!.name, tracking_url: `https://${plan.partner!.domain}/go/clearpath-${rng.int(100, 999)}` };
    const d: Draft = { ...draftFor(plan, renderTemplate(tpl, fields), day0), product: tpl.product, offerType: tpl.offerType, channel: tpl.channel, platform: undefined, title: `${tpl.name} - ${plan.partner!.name}` };
    const it = wf.submit(s, ctxAt(t0), plan.submitterId, { draft: d, templateId: tpl.id, templateFields: fields, requesterId: plan.requesterId });
    if (it.spotCheck?.status === 'pending') {
      const t = at(addBusinessDays(day0, rng.int(1, 3)), rng.int(9, 16));
      if (before(t)) wf.resolveSpotCheck(s, ctxAt(t), rng.pick(['u-pshah', 'u-rdiaz', 'u-tbecker']), it.id, true, '');
    }
    launch(s, rng, it, ctxAt, before);
    return;
  }

  // Drafting: the requester sees the pre-check and fixes most blocking findings before submitting.
  const full = composeCopy(plan.spec, o.ref, day0);
  const seen = blocking(precheck(draftFor(plan, full, day0), o.ref, day0)).map((f) => f.key);
  const kept = plan.spec.defects.filter(() => !rng.chance(plan.fixBeforeSubmit));
  const spec1: CopySpec = { ...plan.spec, defects: kept };
  const copy1 = composeCopy(spec1, o.ref, day0);
  const pc1 = precheck(draftFor(plan, copy1, day0), o.ref, day0);
  const responses: Record<string, string> = {};
  for (const f of blocking(pc1)) {
    const hiddenFp = f.criterionId === 'PL-02' && plan.spec.hidden.includes('company_age') && !kept.includes('PL-02');
    responses[f.key] = hiddenFp ? EXPLANATIONS.company_age! : EXPLANATIONS[f.criterionId as Defect] ?? 'We believe this wording is acceptable; please advise.';
  }
  let it = wf.submit(s, ctxAt(t0), plan.submitterId, { draft: draftFor(plan, copy1, day0), responses, seenBlocking: seen, requesterId: plan.requesterId });

  let spec = spec1;
  for (let round = 1; round <= 3; round++) {
    const v = wf.latest(it)!;
    const reviewerId = it.assigneeId ?? rng.pick(reviewers(plan.product)).id;
    const pickDay = addBusinessDays(dayOf(v.createdAt), rng.weighted([[0, 0.3], [1, 0.35], [2, 0.2], [3, 0.1], [4, 0.05]] as const));
    let t = at(pickDay, Math.max(rng.int(9, 16), businessHour(v.createdAt, TZ) + 1), rng.int(0, 59));
    if (!before(t)) return;
    const c = ctxAt(t);
    wf.startReview(s, c, reviewerId, it.id);
    // Blocking: real defects confirmed; the company-age false positive dismissed.
    for (const f of blocking(v.precheck)) {
      if (v.review.dispositions[f.key]) continue;
      const fp = f.criterionId === 'PL-02' && spec.hidden.includes('company_age') && !spec.defects.includes('PL-02');
      if (fp) wf.disposeFinding(s, c, reviewerId, it.id, f.key, 'dismissed', 'false_match', '"10 years" is company history, not a loan term.');
      else wf.disposeFinding(s, c, reviewerId, it.id, f.key, 'confirmed');
    }
    // Advisory: judgment calls, decided at reviewer-specific rates.
    const keepFeatures: FeatureId[] = [];
    for (const f of v.precheck.findings.filter((x) => x.kind === 'advisory')) {
      if (v.review.dispositions[f.key]) { keepFeatures.push(f.featureId as FeatureId); continue; }
      const p = (CONFIRM_FEATURE[f.featureId as FeatureId] ?? 0.5) * (CONFIRM_FACTOR[reviewerId] ?? 1);
      if (rng.chance(p)) wf.disposeFinding(s, c, reviewerId, it.id, f.key, 'confirmed');
      else { wf.disposeFinding(s, c, reviewerId, it.id, f.key, 'dismissed', 'acceptable_in_context', 'Fine in this context.'); keepFeatures.push(f.featureId as FeatureId); }
    }
    if (round === 1 && plan.missedReason && (!plan.missedReason.quote || v.copy.includes(plan.missedReason.quote))) {
      wf.addFinding(s, c, reviewerId, it.id, plan.missedReason.reasonId, plan.missedReason.note, plan.missedReason.quote);
    }
    if (round === 1 && plan.escalate) {
      wf.escalate(s, c, reviewerId, it.id, rng.chance(0.75) ? 'legal' : 'fair_lending', 'Is this claim supportable as written?');
      const ta = at(addBusinessDays(dayOf(t), rng.int(1, 3)), rng.int(9, 17));
      if (!before(ta)) return;
      wf.resolveEscalation(s, ctxAt(ta), 'u-arivera', it.id, 'cleared', 'Cleared as written; keep substantiation on file.');
      t = at(addBusinessDays(dayOf(ta), rng.int(0, 1)), 17, rng.int(0, 59));
      if (!before(t)) return;
    }
    const cNext = ctxAt(t);
    const vNow = wf.latest(it)!;
    const needsChanges = vNow.precheck.findings.some((f) => vNow.review.dispositions[f.key]?.status === 'confirmed') || vNow.review.added.length > 0;
    if (needsChanges) {
      if (round === 1 && plan.rejectAfterRound1) {
        wf.reject(s, cNext, reviewerId, it.id, 'R-J-DEBT-FREE', 'The concept relies on a debt-relief outcome we can\'t support. Please start over with a different message.');
        return;
      }
      wf.requestChanges(s, cNext, reviewerId, it.id, 'Thanks. A few things to fix before this can go out.');
      const tf = at(addBusinessDays(dayOf(t), rng.weighted([[0, 0.2], [1, 0.4], [2, 0.25], [3, 0.15]] as const)), rng.int(9, 17), rng.int(0, 59));
      if (!before(tf) || Date.parse(tf) <= Date.parse(t)) return;
      spec = { ...spec, defects: [], features: keepFeatures, hidden: spec.hidden.filter((h) => h !== 'rephrased_guarantee') };
      const day = dayOf(tf);
      const copy = composeCopy(spec, o.ref, day);
      const pcN = precheck(draftFor(plan, copy, day), o.ref, day);
      const resp: Record<string, string> = {};
      for (const f of blocking(pcN)) resp[f.key] = EXPLANATIONS.company_age!;
      it = wf.submit(s, ctxAt(tf), plan.submitterId, { itemId: it.id, draft: draftFor(plan, copy, dayOf(it.createdAt)), responses: resp, changeNote: 'Fixed the items you flagged.', requesterId: plan.requesterId });
      continue;
    }
    for (const h of wf.approvalBlockers(s, cNext, it).length ? hChecks(o, it) : []) wf.setChecklist(s, cNext, reviewerId, it.id, h, true);
    const conditions = plan.channel === 'paid_social' && rng.chance(0.15) ? `${plan.platform ?? 'Meta'} placements only.` : undefined;
    wf.approve(s, cNext, reviewerId, it.id, { conditions });
    if (it.status === 'pending_second_approval') {
      const t2 = at(addBusinessDays(dayOf(t), rng.int(0, 1)), 17, rng.int(30, 59));
      if (!before(t2) || Date.parse(t2) <= Date.parse(t)) return;
      wf.secondApprove(s, ctxAt(t2), it.pendingDecision!.by === 'u-mchen' ? 'u-dokafor' : 'u-mchen', it.id);
    }
    launch(s, rng, it, ctxAt, before);
    return;
  }
}

function hChecks(o: SeedOptions, it: Submission) {
  return o.human.filter((h) => (!h.appliesTo.channels || h.appliesTo.channels.includes(it.channel))
    && (!h.appliesTo.products || h.appliesTo.products.includes(it.product))
    && (!h.appliesTo.offerTypes || h.appliesTo.offerTypes.includes(it.offerType))).map((h) => h.id);
}

function launch(s: ReviewState, rng: Rng, it: Submission, ctxAt: (now: string) => wf.Ctx, before: (t: string) => boolean) {
  if (!wf.isApprovedStatus(it.status) || !rng.chance(0.85)) return;
  const d = wf.currentDecision(it)!;
  // An approval that needed a co-sign takes effect at the second approval, not the first.
  const approvedAt = d.secondApproval?.at ?? d.at;
  const day = addCalendarDays(dayOf(approvedAt), rng.int(0, 3));
  const t = at(day, 8, rng.int(0, 59));
  if (!before(t) || Date.parse(t) <= Date.parse(approvedAt)) return;
  wf.markLaunched(s, ctxAt(t), it.submittedById, it.id, day);
  if (rng.chance(0.12)) {
    const tr = at(addCalendarDays(day, rng.int(20, 40)), 12);
    if (before(tr)) wf.retire(s, ctxAt(tr), it.submittedById, it.id);
  }
}

/** Hand-made items that make every part of the product visible in the demo. */
function showcase(s: ReviewState, o: SeedOptions, ctxAt: (now: string) => wf.Ctx) {
  const nowMs = Date.parse(o.now);
  const ago = (minutes: number) => new Date(nowMs - minutes * 60000).toISOString();
  const today = dayOf(o.now);
  const prevBiz = (n: number) => { let d = today; for (let i = 0; i < n; i++) { d = addCalendarDays(d, -1); while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addCalendarDays(d, -1); } return d; };
  const mk = (plan: Partial<Plan> & Pick<Plan, 'requesterId' | 'product' | 'offerType' | 'channel' | 'title'>, extra: Partial<CopySpec>): Plan => ({
    submitterId: plan.requesterId, fixBeforeSubmit: 1, ...plan,
    spec: { product: plan.product, offerType: plan.offerType, channel: plan.channel, partnerName: plan.partner?.name, defects: [], features: [], hidden: [], variant: 0, ...extra },
  });
  const sub = (plan: Plan, when: string, responses: Record<string, string> = {}, seenDefects: Defect[] = []) => {
    const day = dayOf(when);
    const copy = composeCopy(plan.spec, o.ref, day);
    const seen = seenDefects.length ? blocking(precheck(draftFor(plan, composeCopy({ ...plan.spec, defects: [...plan.spec.defects, ...seenDefects] }, o.ref, day), day), o.ref, day)).map((f) => f.key) : [];
    const pc = precheck(draftFor(plan, copy, day), o.ref, day);
    const resp: Record<string, string> = {};
    for (const f of blocking(pc)) resp[f.key] = responses[f.criterionId!] ?? 'Please advise.';
    return wf.submit(s, ctxAt(when), plan.submitterId, { draft: draftFor(plan, copy, day), responses: resp, seenBlocking: seen, requesterId: plan.requesterId });
  };
  const partner = (id: string) => PARTNERS.find((p) => p.id === id)!;

  // 1. Fast lane: clean, submitted this morning; requester fixed two issues while drafting.
  sub(mk({ requesterId: 'u-jortiz', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'Meta', title: 'New Year debt consolidation carousel' }, { variant: 0 }), ago(95), {}, ['PL-01', 'PQ-01']);
  // 2. Needs attention: the company-age false positive, explained by the requester.
  sub(mk({ requesterId: 'u-lbrooks', product: 'personal_loan', offerType: 'product', channel: 'web', title: 'About-us page loan module' }, { hidden: ['company_age'], variant: 3 }), ago(240), { 'PL-02': EXPLANATIONS.company_age! });
  // 3. Standard lane: superlative judgment call (team history shows it's usually changed).
  sub(mk({ requesterId: 'u-spatel', product: 'credit_card', offerType: 'product', channel: 'paid_search', platform: 'Google', title: 'Balance transfer search ads - Q1' }, { features: ['J-SUPERLATIVE'], variant: 1 }), ago(60 * 26));
  // 4. Version 2 waiting: changes were requested on v1 (stale rate + urgency); v2 fixes them.
  {
    const plan = mk({ requesterId: 'u-mwebb', product: 'personal_loan', offerType: 'prequalification', channel: 'email', title: 'Rate check reminder email #4' }, { defects: ['PL-03'], features: ['J-URGENCY', 'J-SPEED'], variant: 2 });
    const t1 = at(prevBiz(2), 9, 10);
    const it = sub(plan, t1, { 'PL-03': 'Rates were pulled from last quarter\'s deck.' });
    const v = wf.latest(it)!;
    const c = ctxAt(at(prevBiz(1), 10, 5));
    const rv = it.assigneeId!;
    for (const f of v.precheck.findings) {
      if (f.featureId === 'J-SPEED') wf.disposeFinding(s, c, rv, it.id, f.key, 'dismissed', 'acceptable_in_context', 'Rate check really does take minutes.');
      else wf.disposeFinding(s, c, rv, it.id, f.key, 'confirmed');
    }
    wf.requestChanges(s, c, rv, it.id, 'Two fixes and this is good to go.');
    const day = dayOf(ago(120));
    const copy2 = composeCopy({ ...plan.spec, defects: [], features: ['J-SPEED'] }, o.ref, day);
    wf.submit(s, ctxAt(ago(120)), 'u-mwebb', { itemId: it.id, draft: draftFor(plan, copy2, day), changeNote: 'Updated the APR range and removed "Limited time offer".', requesterId: 'u-mwebb' });
  }
  // 5. Escalated to legal, due tomorrow.
  {
    const it = sub(mk({ requesterId: 'u-jortiz', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'TikTok', title: 'Customer story video - debt payoff' }, { features: ['J-TESTIMONIAL'], variant: 1 }), at(prevBiz(1), 9, 20));
    const c = ctxAt(at(prevBiz(1), 11, 0));
    wf.startReview(s, c, it.assigneeId!, it.id);
    wf.escalate(s, c, it.assigneeId!, it.id, 'legal', 'Customer testimonial about paying off debt: do we have the release and substantiation on file?');
  }
  // 6. Awaiting second approval: reviewer dismissed a blocking finding.
  {
    const it = sub(mk({ requesterId: 'u-klee', partner: partner('p-loanlantern'), product: 'personal_loan', offerType: 'prequalification', channel: 'affiliate', title: 'Partner review page module - LoanLantern' }, { hidden: ['company_age'], variant: 2 }), at(prevBiz(1), 13, 0), { 'PL-02': '"10 years" refers to how long the partner has reviewed lenders.' });
    const c = ctxAt(at(prevBiz(1), 15, 30));
    const rv = it.assigneeId!;
    for (const f of wf.latest(it)!.precheck.findings) wf.disposeFinding(s, c, rv, it.id, f.key, 'dismissed', 'false_match', '"10 years" is not a loan term here.');
    for (const h of hChecks(o, it)) wf.setChecklist(s, c, rv, it.id, h, true);
    wf.approve(s, c, rv, it.id);
  }
  // 6b. Two earlier approvals of the same false positive ("10 years" is company history, not a loan
  // term), so the dashboard's rule-performance check reliably has enough cases to flag PL-02.
  for (const [i, title] of ['About-us page loan module - spring', 'Brand story page - personal loans'].entries()) {
    const day = prevBiz(12 + 9 * i);
    const it = sub(mk({ requesterId: 'u-lbrooks', product: 'personal_loan', offerType: 'product', channel: 'web', title }, { hidden: ['company_age'], variant: 2 + i }), at(day, 10, 0), { 'PL-02': EXPLANATIONS.company_age! });
    const c = ctxAt(at(day, 14, 0));
    const rv = it.assigneeId!;
    for (const f of wf.latest(it)!.precheck.findings) wf.disposeFinding(s, c, rv, it.id, f.key, 'dismissed', 'false_match', '"10 years" is company history, not a loan term.');
    for (const h of hChecks(o, it)) wf.setChecklist(s, c, rv, it.id, h, true);
    wf.approve(s, c, rv, it.id);
    wf.secondApprove(s, ctxAt(at(day, 16, 30)), 'u-mchen', it.id);
    wf.markLaunched(s, ctxAt(at(addBusinessDays(day, 1), 9, 0)), 'u-lbrooks', it.id, addBusinessDays(day, 1));
  }
  // 7. Overdue: submitted four business days ago, never picked up.
  sub(mk({ requesterId: 'u-hkim', product: 'credit_card', offerType: 'product', channel: 'direct_mail', title: 'Balance transfer postcard - spring drop' }, { features: ['J-SAVINGS'], variant: 2 }), at(prevBiz(4), 16, 40));
  // 8. Changes requested, waiting on Jessica.
  {
    const plan = mk({ requesterId: 'u-jortiz', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'Meta', title: 'Check-your-rate retargeting video - Q1' }, { defects: ['PQ-01'], features: ['J-INSTANT'], variant: 1 });
    const it = sub(plan, at(prevBiz(1), 10, 0), { 'PQ-01': 'Our design team said this is standard wording.' });
    const c = ctxAt(at(prevBiz(1), 16, 20));
    for (const f of wf.latest(it)!.precheck.findings) wf.disposeFinding(s, c, it.assigneeId!, it.id, f.key, 'confirmed');
    wf.addFinding(s, c, it.assigneeId!, it.id, 'R-P-LEGIBILITY', 'The disclosure frame is only on screen for one second; keep it up for at least four.');
    // A comment on selected text in the ad.
    const v1 = wf.latest(it)!;
    const quote = 'Instant decision online.';
    const start = v1.copy.indexOf(quote);
    if (start >= 0) wf.comment(s, c, it.assigneeId!, it.id, '"Instant" needs proof the decision really is immediate. "Decision in minutes" is fine if it\'s true.', false, { version: v1.n, start, end: start + quote.length, quote });
    wf.requestChanges(s, c, it.assigneeId!, it.id, 'Prequalification ads can\'t say "pre-approved". Notes below.');
  }
  // 9. Draft in progress.
  wf.saveDraft(s, ctxAt(ago(30)), 'u-jortiz', { draft: { ...draftFor(mk({ requesterId: 'u-jortiz', product: 'credit_card', offerType: 'prequalification', channel: 'paid_social', platform: 'Meta', title: 'Card prequal story ad' }, {}), 'Transfer your balance and save.\nRates as low as 0% intro APR.', today) } });
  // 11. Partly reviewed: Tom has started on a NestQuote mortgage page.
  {
    const it = sub(mk({ requesterId: 'u-bcarter', partner: partner('p-nestquote'), product: 'mortgage', offerType: 'prequalification', channel: 'affiliate', title: 'Partner comparison listing - NestQuote' }, { features: ['J-SPEED'], variant: 1 }), ago(60 * 5));
    const c = ctxAt(ago(25));
    wf.assign(s, c, 'u-tbecker', it.id, 'u-tbecker');
    wf.startReview(s, c, 'u-tbecker', it.id);
    wf.setChecklist(s, c, 'u-tbecker', it.id, 'H-IMPRESSION', true);
    wf.setChecklist(s, c, 'u-tbecker', it.id, 'H-PARTNER', true);
  }
  // 10. A template approval selected for a random spot check, today (selection forced for the demo).
  {
    const tpl = s.templates.find((t) => t.id === 'TPL-PL-AFF-01')!;
    const fields = { partner_name: 'BudgetBee Blog', tracking_url: 'https://budgetbee.example/go/clearpath-412' };
    const base = { requesterId: 'u-clane', partner: partner('p-budgetbee'), product: tpl.product, offerType: tpl.offerType, channel: tpl.channel, title: `${tpl.name} - BudgetBee Blog` };
    const rate = s.settings.spotCheckRate;
    s.settings.spotCheckRate = 1;
    wf.submit(s, ctxAt(ago(50)), 'u-clane', { draft: { ...draftFor(mk(base, {}), renderTemplate(tpl, fields), today), title: base.title }, templateId: tpl.id, templateFields: fields });
    s.settings.spotCheckRate = rate;
  }
  // 12. Ad text read from a PDF: the requester deleted "You're pre-approved!" from the text but not
  // from the mailer itself, and page 2 is a scanned reply card the reader can't read. Last, so it
  // doesn't change who the items above are assigned to.
  {
    const plan = mk({ requesterId: 'u-jortiz', product: 'personal_loan', offerType: 'prequalification', channel: 'direct_mail', title: 'Holiday mailer - January drop' }, {});
    const read = SAMPLE_MAILER.extraction!.text;
    const copy = read.replace("You're pre-approved!\n", '').replace('Combine high-interest', 'Combine your high-interest');
    const draft = { ...draftFor(plan, copy, today), description: 'Letter-size mailer, 2 pages: offer letter and reply card.' };
    const pc = withFileFindings(precheck(draft, o.ref, today), draft, [SAMPLE_MAILER], SAMPLE_MAILER.sha256, o.ref);
    const responses = Object.fromEntries(blocking(pc).map((f) => [f.key, 'The printer has the corrected file; this line is gone from the final print run.']));
    wf.submit(s, ctxAt(ago(40)), 'u-jortiz', { draft, assets: [SAMPLE_MAILER], copySource: SAMPLE_MAILER.sha256, responses, requesterId: 'u-jortiz' });
  }
}
