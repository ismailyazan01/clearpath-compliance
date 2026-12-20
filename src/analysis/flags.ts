// Turns check and model results into a prioritized review list for counsel.

import type { Flag, FlagTier, ItemFinding, LiveStatus, ReferenceData } from '../types.js';
import { isApproved } from '../import/normalize.js';
import { isClearingException } from './exceptions.js';

const TIER_ORDER: Record<FlagTier, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const LIVE_ORDER: Record<LiveStatus, number> = { live: 0, possibly_live: 1, unknown: 2, not_live: 3 };
const isLiveish = (l: LiveStatus) => l === 'live' || l === 'possibly_live';

export function buildFlags(findings: ItemFinding[], ref: ReferenceData): Flag[] {
  const titles = new Map(ref.criteria.map((c) => [c.id, c.title]));
  const ftitles = new Map(ref.judgmentFeatures.map((f) => [f.id, f.title]));
  const flags: Flag[] = [];
  for (const f of findings) {
    const it = f.item;
    const base = {
      itemId: it.id, live: it.live, reviewer: it.reviewer, decisionDate: it.decisionDate,
      product: it.product, offerType: it.offerType, channel: it.channel, exceptions: f.exceptions,
    };
    const documented = f.exceptions.some(isClearingException);
    if (isApproved(it.decision) && f.hard.status === 'fail') {
      const failed = f.hard.results.filter((r) => r.status === 'fail');
      const tier: FlagTier = documented ? 'medium' : isLiveish(it.live) ? 'critical' : 'high';
      flags.push({
        ...base, kind: 'hard_rule_approval', tier,
        disposition: documented ? 'documented_exception_verify' : 'open',
        summary: `Approved although ${failed.length} hard criteri${failed.length === 1 ? 'on' : 'a'} failed: ` +
          failed.map((r) => `${r.criterionId} (${titles.get(r.criterionId)})`).join('; '),
        failedCriteria: failed.map((r) => r.criterionId),
        evidence: failed.flatMap((r): Flag['evidence'] => (r.evidence.length
          ? r.evidence.slice(0, 2).map((e) => ({ criterionId: r.criterionId, quote: e.quote }))
          : [{ criterionId: r.criterionId, missing: r.message }])),
      });
    }
    const j = f.judgment;
    if (j.flagged && j.direction) {
      const approved = j.direction === 'approved_against_pattern';
      const tier: FlagTier = approved ? (documented ? 'medium' : isLiveish(it.live) ? 'high' : 'medium') : 'low';
      const drivers = (j.contributions ?? []).slice(0, 3).map((c) => ftitles.get(c.feature) ?? c.feature);
      flags.push({
        ...base, kind: j.direction, tier,
        disposition: documented ? 'documented_exception_verify' : 'open',
        summary: approved
          ? `Approved, but comparable items were approved only ~${Math.round((j.pApprove ?? 0) * 100)}% of the time` +
            (drivers.length ? ` (driven by: ${drivers.join(', ')})` : '')
          : `Rejected, but comparable items were approved ~${Math.round((j.pApprove ?? 0) * 100)}% of the time and no hard criterion failed`,
        failedCriteria: [],
        evidence: f.features.flatMap((h) => h.evidence.slice(0, 1).map((e) => ({ feature: h.featureId, quote: e.quote }))),
        pObserved: j.pObserved,
      });
    }
  }
  return flags.sort((a, b) =>
    TIER_ORDER[a.tier] - TIER_ORDER[b.tier]
    || (a.disposition === b.disposition ? 0 : a.disposition === 'open' ? -1 : 1)
    || LIVE_ORDER[a.live] - LIVE_ORDER[b.live]
    || (b.decisionDate ?? '').localeCompare(a.decisionDate ?? '')
    || a.itemId.localeCompare(b.itemId));
}
