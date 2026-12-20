// The review pipeline as stages and flows between them. Stages come from each item's current
// state; flows come from replaying the append-only audit log, so the picture is exactly what
// happened, event by event. Pure: the web app and the tests run the same code.

import type { ReviewState, Submission } from './model.js';
import { addCalendarDays, businessDate, businessDaysBetween, businessTime, weekStart } from './time.js';

export type Stage = 'draft' | 'queue' | 'review' | 'escalated' | 'second' | 'changes' | 'approved' | 'live' | 'closed';
/** Where a flow starts when an item enters the pipeline. */
export type Source = Stage | 'new';

export const STAGES: Stage[] = ['draft', 'queue', 'review', 'escalated', 'second', 'changes', 'approved', 'live', 'closed'];

export const STAGE_LABEL: Record<Source, string> = {
  new: 'New', draft: 'Draft', queue: 'In queue', review: 'In review', escalated: 'Escalated', second: 'Second approval',
  changes: 'Changes requested', approved: 'Approved, not live', live: 'Live', closed: 'Closed',
};

export const STAGE_HELP: Record<Stage, string> = {
  draft: 'Saved but not submitted',
  queue: 'Submitted, waiting for a reviewer to start',
  review: 'A reviewer is working on it',
  escalated: 'Waiting on legal or fair lending',
  second: 'A blocking finding was dismissed; a lead must co-sign',
  changes: 'Back with the requester to revise',
  approved: 'Approved and not marked live yet',
  live: 'Approved and running',
  closed: 'Rejected, withdrawn, taken down or expired',
};

/** The stage an item is in now. An approval past its expiry date counts as closed. */
export function stageOf(it: Submission, today: string): Stage {
  switch (it.status) {
    case 'draft': return 'draft';
    case 'submitted': return 'queue';
    case 'in_review': return 'review';
    case 'escalated': return 'escalated';
    case 'pending_second_approval': return 'second';
    case 'changes_requested': return 'changes';
    case 'approved': case 'approved_with_conditions': {
      const expires = it.decisions.at(-1)?.expiresOn;
      if (expires && expires <= today) return 'closed';
      return it.launchedAt ? 'live' : 'approved';
    }
    default: return 'closed';
  }
}

/** The stage an item is in after each kind of audit event; events not listed don't move it. */
const AFTER: Record<string, Stage> = {
  draft_created: 'draft', submitted: 'queue', resubmitted: 'queue', auto_approved_template: 'approved',
  review_started: 'review', escalated: 'escalated', escalation_resolved: 'review',
  second_approval_requested: 'second', second_approval_declined: 'review', approved: 'approved',
  changes_requested: 'changes', approval_withdrawn: 'changes', rejected: 'closed', withdrawn: 'closed',
  launched: 'live', retired: 'closed',
};

export interface Transition { from: Source; to: Stage; itemId: string; at: string; eventId?: number; actorId?: string; expired?: boolean }

/**
 * Every move of an item from one stage to another, in time order: the audit log replayed, plus
 * an "expired" move on the day an approval ran out.
 */
export function transitions(s: ReviewState, today: string): Transition[] {
  const current = new Map<string, Stage>();
  const out: Transition[] = [];
  for (const e of s.events) {
    const to = e.itemId ? AFTER[e.type] : undefined;
    if (!to) continue;
    const from = current.get(e.itemId!) ?? 'new';
    if (from === to) continue;
    current.set(e.itemId!, to);
    out.push({ from, to, itemId: e.itemId!, at: e.at, eventId: e.id, actorId: e.actorId });
  }
  for (const it of s.items) {
    const was = current.get(it.id);
    const expires = it.decisions.at(-1)?.expiresOn;
    if ((was === 'approved' || was === 'live') && expires && expires <= today && stageOf(it, today) === 'closed') {
      out.push({ from: was, to: 'closed', itemId: it.id, at: businessTime(expires, 0, 0, s.settings.timeZone), expired: true });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export interface StageSummary { stage: Stage; items: Submission[]; overdue: number; medianDaysInStage?: number }
export interface Flow { from: Source; to: Stage; n: number }
export interface Pipeline { stages: Record<Stage, StageSummary>; flows: Flow[]; moves: Transition[] }

function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const v = [...xs].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * The pipeline for a set of items: where each is now, and the flows between stages from the
 * business date `from` through today. `all` is the full transition list, so callers can reuse it.
 */
export function pipeline(s: ReviewState, items: Submission[], today: string, from: string, all = transitions(s, today)): Pipeline {
  const ids = new Set(items.map((i) => i.id));
  const tz = s.settings.timeZone;
  const entered = new Map<string, string>();
  for (const t of all) if (ids.has(t.itemId)) entered.set(t.itemId, t.at);

  const stages = Object.fromEntries(STAGES.map((st) => [st, { stage: st, items: [] as Submission[], overdue: 0 }])) as Record<Stage, StageSummary>;
  for (const it of items) stages[stageOf(it, today)].items.push(it);
  for (const st of STAGES) {
    const sum = stages[st];
    sum.overdue = sum.items.filter((it) => {
      const due = it.status === 'escalated' ? it.escalations.at(-1)?.dueBy : it.dueBy;
      return !!due && due < today;
    }).length;
    if (st !== 'closed') {
      sum.medianDaysInStage = median(sum.items.map((it) => businessDaysBetween(businessDate(entered.get(it.id) ?? it.createdAt, tz), today)));
    }
  }

  const moves = all.filter((t) => ids.has(t.itemId) && businessDate(t.at, tz) >= from);
  const counts = new Map<string, Flow>();
  for (const t of moves) {
    const k = `${t.from}>${t.to}`;
    const f = counts.get(k) ?? { from: t.from, to: t.to, n: 0 };
    f.n++;
    counts.set(k, f);
  }
  return { stages, flows: [...counts.values()], moves };
}

/** The stages where an item waits on someone, from submission to a decision. */
export const IN_REVIEW: Stage[] = ['queue', 'review', 'escalated', 'second', 'changes'];

export interface WeekSnapshot { week: string; counts: Record<Stage, number> }

/**
 * How many items sat in each stage at the end of each of the last `weeks` weeks (Monday to
 * Sunday on the company clock); the current week counts up to now.
 */
export function stagesByWeek(s: ReviewState, today: string, now: string, weeks = 8, all = transitions(s, today)): WeekSnapshot[] {
  const tz = s.settings.timeZone;
  const first = addCalendarDays(weekStart(today), -7 * (weeks - 1));
  return Array.from({ length: weeks }, (_, i) => {
    const week = addCalendarDays(first, 7 * i);
    const end = i === weeks - 1 ? now : businessTime(addCalendarDays(week, 7), 0, 0, tz);
    const where = new Map<string, Stage>();
    for (const t of all) {
      if (t.at >= end) break;
      where.set(t.itemId, t.to);
    }
    const counts = Object.fromEntries(STAGES.map((st) => [st, 0])) as Record<Stage, number>;
    for (const st of where.values()) counts[st]++;
    return { week, counts };
  });
}
