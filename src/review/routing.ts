// Routing: which lane an item belongs in, who gets it, and in what order the queue is worked.
// Lanes change how much attention an item needs; none of them skips the human review.

import type { Product } from '../types.js';
import type { ReviewState, Submission } from './model.js';
import { addBusinessDays, isoDate } from './time.js';

export type Lane = 'spot_check' | 'attention' | 'standard' | 'fast' | 'escalated' | 'second_approval';

export const LANE_LABEL: Record<Lane, string> = {
  spot_check: 'Spot checks of template approvals',
  attention: 'Needs attention: blocking findings explained by the requester',
  standard: 'Standard: judgment calls to make',
  fast: 'Fast lane: no automated findings',
  escalated: 'Escalated',
  second_approval: 'Awaiting second approval',
};

export const LANE_HELP: Record<Lane, string> = {
  spot_check: 'Random sample of items approved automatically as exact template matches.',
  attention: 'The requester submitted with a blocking finding and an explanation, or a rule could not be evaluated.',
  standard: 'Only advisory findings: wording reviewers decide case by case.',
  fast: 'All automated checks passed. Still a full human review: impression, conspicuousness, fair lending, landing page.',
  escalated: 'Waiting on legal or fair lending.',
  second_approval: 'A blocking finding was dismissed; a lead must co-sign the approval.',
};

const latestVersion = (it: Submission) => it.versions[it.versions.length - 1];

export function laneOf(it: Submission): Lane | undefined {
  if (it.spotCheck?.status === 'pending') return 'spot_check';
  if (it.status === 'escalated') return 'escalated';
  if (it.status === 'pending_second_approval') return 'second_approval';
  if (it.status !== 'submitted' && it.status !== 'in_review') return undefined;
  const v = latestVersion(it);
  if (!v) return undefined;
  const kinds = new Set(v.precheck.findings.map((f) => f.kind));
  if (kinds.has('blocking') || kinds.has('needs_human')) return 'attention';
  if (kinds.has('advisory')) return 'standard';
  return 'fast';
}

const LANE_ORDER: Lane[] = ['second_approval', 'spot_check', 'attention', 'standard', 'fast', 'escalated'];

export function queueOrder(a: Submission, b: Submission): number {
  const da = a.dueBy ?? a.escalations.at(-1)?.dueBy ?? '9999';
  const db = b.dueBy ?? b.escalations.at(-1)?.dueBy ?? '9999';
  return da.localeCompare(db)
    || LANE_ORDER.indexOf(laneOf(a) ?? 'fast') - LANE_ORDER.indexOf(laneOf(b) ?? 'fast')
    || (a.roundStartedAt ?? a.createdAt).localeCompare(b.roundStartedAt ?? b.createdAt);
}

export function openLoad(s: ReviewState, userId: string): number {
  return s.items.filter((i) => i.assigneeId === userId && ['submitted', 'in_review', 'escalated', 'pending_second_approval'].includes(i.status)).length;
}

/** Reviewer with the product skill and the fewest open items; ties go to whoever has been assigned least overall (round robin), then by name. */
export function autoAssign(s: ReviewState, product: Product): string | undefined {
  const pool = s.users.filter((u) => u.role === 'reviewer' && u.skills?.includes(product));
  const candidates = pool.length ? pool : s.users.filter((u) => u.role === 'reviewer');
  const total = (id: string) => s.items.filter((i) => i.assigneeId === id).length;
  return candidates
    .map((u) => ({ u, load: openLoad(s, u.id), total: total(u.id) }))
    .sort((a, b) => a.load - b.load || a.total - b.total || a.u.name.localeCompare(b.u.name))[0]?.u.id;
}

export type LaunchRisk = 'late' | 'at_risk' | 'ok' | undefined;

/** Compares the requester's target launch date with when a decision is due. */
export function launchRisk(it: Submission, today: string): LaunchRisk {
  if (!it.targetLaunch || ['approved', 'approved_with_conditions', 'rejected', 'withdrawn', 'retired'].includes(it.status)) return undefined;
  if (it.targetLaunch < today) return 'late';
  const due = it.dueBy ?? today;
  return it.targetLaunch < due ? 'at_risk' : 'ok';
}

/** Expected decision date shown to requesters before they submit. */
export function expectedDecision(submitDate: string, slaDays: number): string {
  return addBusinessDays(isoDate(submitDate), slaDays);
}
