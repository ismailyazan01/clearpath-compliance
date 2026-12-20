// Suggested rule changes for a compliance lead to accept or reject. Nothing here changes the rules.

import type { ReferenceData } from '../types.js';
import type { MatrixRow, ReasonRow } from './reasons.js';
import type { ReviewerFeatureRow } from './reviewers.js';

export interface Suggestion { type: string; target: string; evidence: string; suggestion: string }

export function suggestRules(
  matrix: { columns: string[]; rows: MatrixRow[] }, reasons: ReasonRow[], itemsWithFeedback: number,
  reviewerFeatures: ReviewerFeatureRow[], ref: ReferenceData, minN: number,
): Suggestion[] {
  const out: Suggestion[] = [];
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  for (const row of matrix.rows) {
    if (row.feature.startsWith('(')) continue;
    for (const col of matrix.columns) {
      if (col === 'all') continue;
      const c = row.cells[col];
      if (!c || c.n < minN || !c.ci) continue;
      if (c.ci[1] < 0.1) {
        out.push({
          type: 'make_hard_rule', target: `${row.feature} on ${col}`,
          evidence: `Approved ${c.approvals}/${c.n} (${pct(c.rate!)}; 95% CI ${pct(c.ci[0])}-${pct(c.ci[1])}) when present on items that passed every hard criterion.`,
          suggestion: `Reviewers consistently reject "${row.title}" on ${col}. Consider making it an explicit hard criterion so it is caught before submission.`,
        });
      } else if (c.ci[0] > 0.95) {
        out.push({
          type: 'low_risk_fast_lane', target: `${row.feature} on ${col}`,
          evidence: `Approved ${c.approvals}/${c.n} (${pct(c.rate!)}; 95% CI ${pct(c.ci[0])}-${pct(c.ci[1])}).`,
          suggestion: `"${row.title}" on ${col} is almost always accepted. Consider removing it from manual focus or adding approved wording to the library.`,
        });
      }
    }
  }
  for (const r of reasons) {
    if (r.kind === 'process' && r.items >= Math.max(5, Math.ceil(0.02 * itemsWithFeedback))) {
      out.push({
        type: 'add_to_intake_or_checklist', target: r.reasonId,
        evidence: `Cited on ${r.items} items (${pct(r.shareOfItemsWithFeedback)} of items with feedback).`,
        suggestion: `"${r.title}" has no automated check. Capture it at intake (required fields) or add it to the reviewer checklist.`,
      });
    }
    if (r.kind === 'hard' && r.corroborationBase !== undefined && r.corroborationBase >= 10 && (r.corroborationRate ?? 1) < 0.5) {
      out.push({
        type: 'check_rule_coverage', target: r.reasonId,
        evidence: `Reviewers cited it on ${r.corroborationBase} rejected items, but the copy check found the matching failure on only ${r.corroborated} (${pct(r.corroborationRate!)}).`,
        suggestion: 'The deterministic check may be missing phrasings reviewers object to. Review the uncorroborated items and widen the pattern if appropriate.',
      });
    }
  }
  const loose = reviewerFeatures.filter((r) => r.finding === 'looser' || r.finding === 'stricter');
  for (const r of loose) {
    const t = ref.judgmentFeatures.find((f) => f.id === r.feature)?.title ?? r.feature;
    out.push({
      type: 'reviewer_calibration', target: `${r.reviewer} / ${r.feature}`,
      evidence: `${r.reviewer} approved ${pct(r.rate)} of ${r.n} items with "${t}" vs ${pct(r.othersRate)} of ${r.othersN} for the rest of the team (z = ${r.z}).`,
      suggestion: `Calibrate on "${t}": write the team's position into the checklist with examples.`,
    });
  }
  return out;
}
