// Metrics for the compliance lead: throughput, turnaround, rounds, backlog, workload, and how
// well each automated rule performs (the alert-fatigue control). All computed from the records.

import type { Product, ReferenceData } from '../types.js';
import { mantelHaenszelZ, wilson, type Stratum } from '../util/stats.js';
import type { DismissReason, ReviewState, Submission } from './model.js';
import { addCalendarDays, businessDate, businessDaysBetween, weekStart } from './time.js';

const dayOf = (s: ReviewState, instant: string) => businessDate(instant, s.settings.timeZone);

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

export interface DecidedRow {
  it: Submission;
  at: string;
  outcome: 'approved' | 'approved_with_conditions' | 'rejected';
  rounds: number;
  businessDays: number;
  roundBusinessDays: number;
  basis: 'review' | 'template_match';
}

/** First decision of each decided item (the original review; later updates are separate rounds). */
export function decidedRows(s: ReviewState): DecidedRow[] {
  const out: DecidedRow[] = [];
  for (const it of s.items) {
    const d = it.decisions[0];
    if (!d || !it.submittedAt) continue;
    const v = it.versions.find((x) => x.n === d.version)!;
    out.push({
      it, at: d.at, outcome: d.outcome, rounds: d.version, basis: d.basis ?? 'review',
      businessDays: businessDaysBetween(dayOf(s, it.submittedAt), dayOf(s, d.at)),
      roundBusinessDays: businessDaysBetween(dayOf(s, v.createdAt), dayOf(s, d.at)),
    });
  }
  return out;
}

export interface Kpis {
  from: string;
  decided: number;
  reviewed: number;
  autoApproved: number;
  approvalRate?: number;
  medianBusinessDaysToDecision?: number;
  meanRounds?: number;
  firstPassApprovalRate?: number;
  slaMetRate?: number;
  submissions: number;
  cleanAtSubmitRate?: number;
  fixedBeforeSubmit: number;
  blockingAtSubmit: number;
  open: number;
  overdue: number;
}

export function kpis(s: ReviewState, today: string, days = 56): Kpis {
  const from = addCalendarDays(today, -days);
  const rows = decidedRows(s).filter((r) => dayOf(s, r.at) >= from);
  const reviewed = rows.filter((r) => r.basis === 'review');
  const firstVersions = s.items.flatMap((it) => (it.versions[0] && dayOf(s, it.versions[0].createdAt) >= from ? [it.versions[0]] : []));
  const allVersions = s.items.flatMap((it) => it.versions.filter((v) => dayOf(s, v.createdAt) >= from));
  const open = s.items.filter((it) => ['submitted', 'in_review', 'escalated', 'pending_second_approval'].includes(it.status));
  return {
    from,
    decided: rows.length,
    reviewed: reviewed.length,
    autoApproved: rows.length - reviewed.length,
    approvalRate: rows.length ? rows.filter((r) => r.outcome !== 'rejected').length / rows.length : undefined,
    medianBusinessDaysToDecision: median(reviewed.map((r) => r.businessDays)),
    meanRounds: mean(reviewed.map((r) => r.rounds)),
    firstPassApprovalRate: reviewed.length ? reviewed.filter((r) => r.rounds === 1 && r.outcome !== 'rejected').length / reviewed.length : undefined,
    slaMetRate: reviewed.length ? reviewed.filter((r) => r.roundBusinessDays <= s.settings.slaBusinessDaysPerRound).length / reviewed.length : undefined,
    submissions: firstVersions.length,
    cleanAtSubmitRate: firstVersions.length ? firstVersions.filter((v) => !v.precheck.findings.some((f) => f.kind === 'blocking')).length / firstVersions.length : undefined,
    fixedBeforeSubmit: allVersions.reduce((a, v) => a + v.fixedBeforeSubmit.length, 0),
    blockingAtSubmit: allVersions.reduce((a, v) => a + v.precheck.findings.filter((f) => f.kind === 'blocking').length, 0),
    open: open.length,
    overdue: open.filter((it) => it.dueBy && it.dueBy < today).length,
  };
}

export interface WeekRow { week: string; decided: number; submitted: number; medianBusinessDays?: number }

export function weekly(s: ReviewState, today: string, weeks = 8): WeekRow[] {
  const end = weekStart(today);
  const starts = Array.from({ length: weeks }, (_, i) => addCalendarDays(end, -7 * (weeks - 1 - i)));
  const rows = decidedRows(s);
  return starts.map((w) => {
    const next = addCalendarDays(w, 7);
    const inWeek = rows.filter((r) => dayOf(s, r.at) >= w && dayOf(s, r.at) < next);
    return {
      week: w,
      decided: inWeek.length,
      submitted: s.items.filter((it) => it.submittedAt && dayOf(s, it.submittedAt) >= w && dayOf(s, it.submittedAt) < next).length,
      medianBusinessDays: median(inWeek.filter((r) => r.basis === 'review').map((r) => r.businessDays)),
    };
  });
}

export function backlogByAge(s: ReviewState, today: string) {
  const buckets = [
    { label: '0-1 business days', min: 0, max: 1, n: 0 },
    { label: '2-3 business days', min: 2, max: 3, n: 0 },
    { label: '4-5 business days', min: 4, max: 5, n: 0 },
    { label: 'Over 5 business days', min: 6, max: Infinity, n: 0 },
  ];
  for (const it of s.items) {
    if (!['submitted', 'in_review', 'escalated', 'pending_second_approval'].includes(it.status) || !it.roundStartedAt) continue;
    const age = businessDaysBetween(dayOf(s, it.roundStartedAt), today);
    buckets.find((b) => age >= b.min && age <= b.max)!.n++;
  }
  return buckets;
}

export function reviewerStats(s: ReviewState, today: string, days = 28) {
  const from = addCalendarDays(today, -days);
  const reviewers = s.users.filter((u) => u.role === 'reviewer' || u.role === 'lead');
  return reviewers.map((u) => {
    const decided = s.items.flatMap((it) => it.decisions.filter((d) => (d.by === u.id || d.secondApproval?.by === u.id) && dayOf(s, d.at) >= from));
    const changes = s.events.filter((e) => e.actorId === u.id && e.type === 'changes_requested' && dayOf(s, e.at) >= from).length;
    return {
      id: u.id, name: u.name, role: u.role,
      open: s.items.filter((it) => it.assigneeId === u.id && ['submitted', 'in_review', 'escalated', 'pending_second_approval'].includes(it.status)).length,
      overdue: s.items.filter((it) => it.assigneeId === u.id && it.dueBy && it.dueBy < today && ['submitted', 'in_review'].includes(it.status)).length,
      decisions: decided.length,
      changesRequested: changes,
    };
  });
}

export interface RuleRow {
  id: string;
  title: string;
  kind: 'blocking' | 'advisory';
  fired: number;
  fixedBeforeSubmit: number;
  confirmed: number;
  dismissed: number;
  byReason: Partial<Record<DismissReason, number>>;
  dismissalRate?: number;
  ci?: [number, number];
  needsTuning: boolean;
  /** Advisory rule reviewers almost always accept: candidate to stop flagging. */
  mostlyAccepted: boolean;
}

/** How often each rule fires and how often reviewers agree. A rule reviewers keep dismissing gets narrowed or downgraded. */
export function rulePerformance(s: ReviewState, ref: ReferenceData, minDecided = 10, maxDismissal = 0.3): RuleRow[] {
  const rows = new Map<string, RuleRow>();
  const row = (id: string, kind: RuleRow['kind']) => {
    let r = rows.get(id);
    if (!r) {
      const title = ref.criteria.find((c) => c.id === id)?.title ?? ref.judgmentFeatures.find((f) => f.id === id)?.title ?? id;
      r = { id, title, kind, fired: 0, fixedBeforeSubmit: 0, confirmed: 0, dismissed: 0, byReason: {}, needsTuning: false, mostlyAccepted: false };
      rows.set(id, r);
    }
    return r;
  };
  for (const c of ref.criteria) row(c.id, 'blocking');
  for (const f of ref.judgmentFeatures) row(f.id, 'advisory');
  for (const it of s.items) {
    for (const v of it.versions) {
      for (const f of v.precheck.findings) {
        if (f.kind === 'needs_human') continue;
        const r = row(f.criterionId ?? f.featureId!, f.kind === 'blocking' ? 'blocking' : 'advisory');
        r.fired++;
        const d = v.review.dispositions[f.key];
        if (!d || d.carriedFrom) continue;
        if (d.status === 'confirmed') r.confirmed++;
        else { r.dismissed++; if (d.reason) r.byReason[d.reason] = (r.byReason[d.reason] ?? 0) + 1; }
      }
      for (const k of v.fixedBeforeSubmit) row(k.split('|')[0], 'blocking').fixedBeforeSubmit++;
    }
  }
  for (const r of rows.values()) {
    const n = r.confirmed + r.dismissed;
    if (n) { r.dismissalRate = r.dismissed / n; r.ci = wilson(r.dismissed, n); }
    r.needsTuning = r.kind === 'blocking' && n >= minDecided && (r.dismissalRate ?? 0) >= maxDismissal;
    r.mostlyAccepted = r.kind === 'advisory' && n >= minDecided && (r.dismissalRate ?? 0) >= 0.8;
  }
  return [...rows.values()];
}

/** Findings reviewers had to add by hand, by reason: where the rules have gaps. */
export function missedByAutomation(s: ReviewState, ref: ReferenceData) {
  const groups = new Map<string, { reasonId: string; title: string; kind: string; n: number; examples: { itemId: string; note: string; quote?: string }[] }>();
  for (const it of s.items) {
    for (const v of it.versions) {
      for (const a of v.review.added) {
        const r = ref.reasons.find((x) => x.id === a.reasonId);
        const g = groups.get(a.reasonId) ?? { reasonId: a.reasonId, title: r?.title ?? a.reasonId, kind: r?.kind ?? '', n: 0, examples: [] };
        g.n++;
        if (g.examples.length < 3) g.examples.push({ itemId: it.id, note: a.note, quote: a.quote });
        groups.set(a.reasonId, g);
      }
    }
  }
  return [...groups.values()].sort((a, b) => b.n - a.n).map((g) => ({
    ...g,
    suggestion: g.kind === 'hard'
      ? `A rule exists for this reason but missed ${g.n} case${g.n > 1 ? 's' : ''}. Add the quoted phrasings to its patterns, then back-test.`
      : g.kind === 'judgment'
        ? `Add the quoted phrasings to the judgment feature so the pre-check flags them as advisory.`
        : `Not detectable from the copy. Consider an intake field or a human checklist item.`,
  }));
}

/** How the team has decided wording like this before (consistency aid shown next to advisory findings). */
export function teamNorm(s: ReviewState, featureId: string, product: Product) {
  let n = 0;
  let accepted = 0;
  for (const it of s.items) {
    if (it.product !== product) continue;
    for (const v of it.versions) {
      const f = v.precheck.findings.find((x) => x.featureId === featureId);
      const d = f && v.review.dispositions[f.key];
      if (!d || d.carriedFrom) continue;
      n++;
      if (d.status === 'dismissed') accepted++;
    }
  }
  return { n, accepted, rate: n ? accepted / n : undefined, ci: n ? wilson(accepted, n) : undefined };
}

export function partnerStats(s: ReviewState) {
  return s.partners.map((p) => {
    const items = s.items.filter((it) => it.partnerId === p.id && it.versions.length);
    const first = items.map((it) => it.versions[0]);
    const decided = items.filter((it) => it.decisions.length);
    return {
      id: p.id, name: p.name, tier: p.tier,
      submissions: items.length,
      viaTemplate: items.filter((it) => it.templateId).length,
      blockingPerSubmission: first.length ? first.reduce((a, v) => a + v.precheck.findings.filter((f) => f.kind === 'blocking').length, 0) / first.length : undefined,
      firstPassApprovalRate: decided.length ? decided.filter((it) => it.decisions[0].version === 1 && it.decisions[0].outcome !== 'rejected').length / decided.length : undefined,
    };
  });
}

/** Reasons behind change requests, in the fixed reason taxonomy: confirmed findings (mapped from their rule) and reviewer-added ones. */
export function changeReasons(s: ReviewState, ref: ReferenceData) {
  const byCriterion = new Map<string, string>();
  const byFeature = new Map<string, string>();
  for (const r of ref.reasons) {
    for (const c of r.criteria ?? []) if (!byCriterion.has(c)) byCriterion.set(c, r.id);
    for (const f of r.features ?? []) if (!byFeature.has(f)) byFeature.set(f, r.id);
  }
  const counts = new Map<string, number>();
  const bump = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const it of s.items) {
    for (const v of it.versions) {
      for (const f of v.precheck.findings) {
        if (v.review.dispositions[f.key]?.status !== 'confirmed') continue;
        bump((f.criterionId ? byCriterion.get(f.criterionId) : byFeature.get(f.featureId!)) ?? f.criterionId ?? f.featureId!);
      }
      for (const a of v.review.added) bump(a.reasonId);
    }
  }
  const title = (id: string) => ref.reasons.find((r) => r.id === id)?.title ?? ref.criteria.find((c) => c.id === id)?.title ?? id;
  return [...counts.entries()].map(([id, n]) => ({ id, title: title(id), n })).sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Reviewer consistency: is a reviewer notably looser or stricter than the rest of the team on the
// same kind of decision? The same question the historical audit asks of the Excel era, asked here
// of the tool's own records. For calibration conversations, not performance ratings.

/** The audit's thresholds: |z| of 2.58 (about 1 in 100 by chance, since many cells are tested at once), and 15 comparable cases each side. */
export const REVIEWER_CONSISTENCY = { minN: 15, z: 2.58 } as const;

export type ConsistencyVerdict = 'higher' | 'lower' | 'in line' | 'too few cases';

export interface ConsistencyMeasure {
  /** The reviewer's cases and successes, counted only where the rest of the team has comparable cases. */
  n: number;
  k: number;
  rate?: number;
  ci?: [number, number];
  othersN: number;
  othersK: number;
  othersRate?: number;
  /** Mantel-Haenszel z across the strata; positive when the reviewer's rate is higher. */
  z: number;
  verdict: ConsistencyVerdict;
  /** Flagged colleagues left out of "the rest of the team" for this measure. */
  without: string[];
}

export interface ReviewerConsistencyRow {
  id: string;
  name: string;
  /** Judgment calls the reviewer let stand ("fine as written"), compared on the same wording and product. */
  judgment: ConsistencyMeasure;
  /** Blocking findings the reviewer dismissed, compared on the same rule. */
  blocking: ConsistencyMeasure;
  /** Reviews in which the reviewer added a finding the rules missed, compared within the same product. */
  added: ConsistencyMeasure;
}

export interface ReviewerFeatureConsistency { reviewerId: string; featureId: string; title: string; measure: ConsistencyMeasure }

interface Unit { by: string; stratum: string; success: boolean }

function measure(units: Unit[], who: string, cfg: { minN: number; z: number }, without: string[] = []): ConsistencyMeasure {
  const cells = new Map<string, Stratum>();
  for (const u of units) {
    if (u.by !== who && without.includes(u.by)) continue;
    const c = cells.get(u.stratum) ?? { a: 0, n1: 0, c: 0, n2: 0 };
    if (u.by === who) { c.n1++; if (u.success) c.a++; } else { c.n2++; if (u.success) c.c++; }
    cells.set(u.stratum, c);
  }
  // Only strata where both sides have cases can be compared.
  const both = [...cells.values()].filter((c) => c.n1 > 0 && c.n2 > 0);
  const n = both.reduce((x, c) => x + c.n1, 0);
  const k = both.reduce((x, c) => x + c.a, 0);
  const othersN = both.reduce((x, c) => x + c.n2, 0);
  const othersK = both.reduce((x, c) => x + c.c, 0);
  const z = mantelHaenszelZ(both);
  const enough = n >= cfg.minN && othersN >= cfg.minN;
  return {
    n, k, rate: n ? k / n : undefined, ci: n ? wilson(k, n) : undefined,
    othersN, othersK, othersRate: othersN ? othersK / othersN : undefined, z,
    verdict: !enough ? 'too few cases' : z >= cfg.z ? 'higher' : z <= -cfg.z ? 'lower' : 'in line',
    without: without.filter((x) => x !== who),
  };
}

/**
 * Compares each reviewer with the rest of the team. With a small team one outlier shifts "the rest"
 * enough to make a colleague look like the opposite outlier, so outliers are found one at a time:
 * the strongest difference is flagged, then everyone else is compared again without the flagged
 * reviewers, until nothing new passes the threshold.
 */
function compareAll(units: Unit[], ids: string[], cfg: { minN: number; z: number }): Map<string, ConsistencyMeasure> {
  const flagged: string[] = [];
  for (;;) {
    const next = ids.filter((id) => !flagged.includes(id))
      .map((id) => ({ id, m: measure(units, id, cfg, flagged) }))
      .filter((x) => x.m.verdict === 'higher' || x.m.verdict === 'lower')
      .sort((a, b) => Math.abs(b.m.z) - Math.abs(a.m.z))[0];
    if (!next) break;
    flagged.push(next.id);
  }
  return new Map(ids.map((id) => [id, measure(units, id, cfg, flagged)]));
}

export function reviewerConsistency(s: ReviewState, ref: ReferenceData, today: string, days = 91, cfg: { minN: number; z: number } = REVIEWER_CONSISTENCY) {
  const from = addCalendarDays(today, -days);
  const judgment: (Unit & { featureId: string; product: Product })[] = [];
  const blockingUnits: Unit[] = [];
  const added: Unit[] = [];
  for (const it of s.items) {
    for (const v of it.versions) {
      const touched = new Set<string>();
      for (const f of v.precheck.findings) {
        const d = v.review.dispositions[f.key];
        // A carried-over dismissal was decided on an earlier version; count each decision once.
        if (!d || d.carriedFrom || dayOf(s, d.at) < from) continue;
        touched.add(d.by);
        if (f.kind === 'advisory' && f.featureId) judgment.push({ by: d.by, stratum: `${f.featureId}|${it.product}`, success: d.status === 'dismissed', featureId: f.featureId, product: it.product });
        else if (f.kind === 'blocking' && f.criterionId) blockingUnits.push({ by: d.by, stratum: f.criterionId, success: d.status === 'dismissed' });
      }
      const adders = new Set(v.review.added.filter((a) => dayOf(s, a.at) >= from).map((a) => a.by));
      for (const by of adders) touched.add(by);
      for (const by of touched) added.push({ by, stratum: it.product, success: adders.has(by) });
    }
  }
  const people = s.users.filter((u) => (u.role === 'reviewer' || u.role === 'lead') && [...judgment, ...blockingUnits, ...added].some((x) => x.by === u.id));
  const ids = people.map((u) => u.id);
  const j = compareAll(judgment, ids, cfg), b = compareAll(blockingUnits, ids, cfg), a = compareAll(added, ids, cfg);
  const rows: ReviewerConsistencyRow[] = people.map((u) => ({ id: u.id, name: u.name, judgment: j.get(u.id)!, blocking: b.get(u.id)!, added: a.get(u.id)! }));
  const byFeature: ReviewerFeatureConsistency[] = [];
  for (const f of ref.judgmentFeatures) {
    const units = judgment.filter((x) => x.featureId === f.id).map((x) => ({ ...x, stratum: x.product }));
    const fm = compareAll(units, ids, cfg);
    for (const u of people) if (units.some((x) => x.by === u.id)) byFeature.push({ reviewerId: u.id, featureId: f.id, title: f.title, measure: fm.get(u.id)! });
  }
  return { rows, byFeature, from };
}

