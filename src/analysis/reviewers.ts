// Reviewer consistency: is a reviewer notably looser or stricter than the rest of the team on the
// same kind of item? Uses a two-proportion z-test against everyone else; a stricter threshold than
// 1.96 is used by default because many reviewer x feature cells are tested at once.

import type { ItemFinding, ReferenceData } from '../types.js';
import { isApproved } from '../import/normalize.js';
import { isEligible } from '../model/judgment.js';
import { round, twoProportionZ, wilson } from '../util/stats.js';

export interface ReviewerConfig { minN: number; z: number }

export interface ReviewerRow {
  reviewer: string; decided: number; approvals: number; approvalRate: number;
  hardAssessedApprovals: number; hardFailApprovals: number; hardFailApprovalRate: number;
  teamHardFailApprovalRate: number; hardFailZ: number; hardFailOutlier: boolean;
  judgmentFlags: number;
}
export interface ReviewerFeatureRow {
  reviewer: string; feature: string; n: number; approvals: number; rate: number; ci: [number, number];
  othersN: number; othersRate: number; z: number; finding: 'looser' | 'stricter' | 'in line' | 'too few cases';
}

export function reviewerConsistency(findings: ItemFinding[], ref: ReferenceData, cfg: ReviewerConfig) {
  const decided = findings.filter((f) => isApproved(f.item.decision) || f.item.decision === 'rejected');
  const name = (f: ItemFinding) => f.item.reviewer?.trim() || '(unassigned)';
  const reviewers = [...new Set(decided.map(name))].sort();
  const summary: ReviewerRow[] = [];
  const byFeature: ReviewerFeatureRow[] = [];
  const assessedApprovals = decided.filter((f) => isApproved(f.item.decision) && f.hard.status !== 'not_assessed');
  const eligible = decided.filter((f) => !isEligible(f, ref));
  for (const r of reviewers) {
    const mine = decided.filter((f) => name(f) === r);
    const approvals = mine.filter((f) => isApproved(f.item.decision)).length;
    const myAssessed = assessedApprovals.filter((f) => name(f) === r);
    const others = assessedApprovals.filter((f) => name(f) !== r);
    const myFail = myAssessed.filter((f) => f.hard.status === 'fail').length;
    const otherFail = others.filter((f) => f.hard.status === 'fail').length;
    const z = twoProportionZ(myFail, myAssessed.length, otherFail, others.length);
    summary.push({
      reviewer: r, decided: mine.length, approvals, approvalRate: round(approvals / Math.max(1, mine.length)),
      hardAssessedApprovals: myAssessed.length, hardFailApprovals: myFail,
      hardFailApprovalRate: round(myFail / Math.max(1, myAssessed.length)),
      teamHardFailApprovalRate: round(otherFail / Math.max(1, others.length)),
      hardFailZ: round(z, 2), hardFailOutlier: myAssessed.length >= cfg.minN && z >= cfg.z,
      judgmentFlags: mine.filter((f) => f.judgment.flagged).length,
    });
    for (const feat of ref.judgmentFeatures) {
      const has = (f: ItemFinding) => f.features.some((h) => h.featureId === feat.id);
      const m = eligible.filter((f) => name(f) === r && has(f));
      const o = eligible.filter((f) => name(f) !== r && has(f));
      if (m.length === 0) continue;
      const ma = m.filter((f) => isApproved(f.item.decision)).length;
      const oa = o.filter((f) => isApproved(f.item.decision)).length;
      const zf = twoProportionZ(ma, m.length, oa, o.length);
      const enough = m.length >= cfg.minN && o.length >= cfg.minN;
      byFeature.push({
        reviewer: r, feature: feat.id, n: m.length, approvals: ma, rate: round(ma / m.length),
        ci: wilson(ma, m.length).map((v) => round(v)) as [number, number],
        othersN: o.length, othersRate: round(oa / Math.max(1, o.length)), z: round(zf, 2),
        finding: !enough ? 'too few cases' : zf >= cfg.z ? 'looser' : zf <= -cfg.z ? 'stricter' : 'in line',
      });
    }
  }
  return { summary, byFeature };
}
