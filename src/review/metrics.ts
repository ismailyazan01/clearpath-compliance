// Metrics for the compliance lead: throughput, turnaround, rounds, backlog, workload, and how
// well each automated rule performs (the alert-fatigue control). All computed from the records.

import type { Product, ReferenceData } from '../types.js';
import { wilson } from '../util/stats.js';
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
