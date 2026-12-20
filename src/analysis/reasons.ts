// Top rejection / revision reasons, acceptance reasons, and the judgment probability matrix.

import type { ItemFinding, Product, ReferenceData } from '../types.js';
import { PRODUCTS } from '../types.js';
import { isApproved } from '../import/normalize.js';
import { isEligible } from '../model/judgment.js';
import { round, wilson } from '../util/stats.js';

const usable = (f: ItemFinding) => f.reasons.filter((l) => l.verification !== 'incorrect');

/**
 * Reasons that refer to the version that was actually decided: everything for a single-round item,
 * otherwise only what the final compliance email says. Earlier-round feedback is about issues that
 * may have been fixed, so it cannot be compared with the decided copy.
 */
export function decisionReasons(f: ItemFinding): Set<string> {
  const labels = usable(f);
  if (f.item.rounds === 1) return new Set(labels.map((l) => l.reasonId));
  const last = f.item.lastComplianceEmail;
  return new Set(labels.filter((l) => last && l.source === last).map((l) => l.reasonId));
}

export interface ReasonRow {
  reasonId: string; title: string; kind: string;
  items: number; rejectedItems: number; approvedAfterRevision: number; shareOfItemsWithFeedback: number;
  corroborated?: number; corroborationRate?: number; corroborationBase?: number;
  llmLabels: number;
}

export function topReasons(findings: ItemFinding[], ref: ReferenceData) {
  const withFeedback = findings.filter((f) => usable(f).some((l) => ref.reasons.find((r) => r.id === l.reasonId)?.kind !== 'acceptance'));
  const rows: ReasonRow[] = [];
  for (const r of ref.reasons) {
    if (r.kind === 'acceptance') continue;
    const citing = findings.filter((f) => usable(f).some((l) => l.reasonId === r.id));
    if (citing.length === 0) continue;
    const row: ReasonRow = {
      reasonId: r.id, title: r.title, kind: r.kind,
      items: citing.length,
      rejectedItems: citing.filter((f) => f.item.decision === 'rejected').length,
      approvedAfterRevision: citing.filter((f) => isApproved(f.item.decision)).length,
      shareOfItemsWithFeedback: round(citing.length / Math.max(1, withFeedback.length)),
      llmLabels: citing.reduce((a, f) => a + usable(f).filter((l) => l.reasonId === r.id && l.method === 'llm').length, 0),
    };
    // For rejected items whose decision feedback cites the reason: does the copy check find it too?
    const decidedOn = citing.filter((f) => f.item.decision === 'rejected' && f.hard.status !== 'not_assessed' && decisionReasons(f).has(r.id));
    if (r.criteria?.length) {
      const rej = decidedOn;
      const corr = rej.filter((f) => r.criteria!.some((c) => f.hard.failedCriteria.includes(c))).length;
      row.corroborationBase = rej.length;
      row.corroborated = corr;
      row.corroborationRate = rej.length ? round(corr / rej.length) : undefined;
    } else if (r.features?.length) {
      const rej = decidedOn;
      const corr = rej.filter((f) => r.features!.some((x) => f.features.some((h) => h.featureId === x))).length;
      row.corroborationBase = rej.length;
      row.corroborated = corr;
      row.corroborationRate = rej.length ? round(corr / rej.length) : undefined;
    }
    rows.push(row);
  }
  rows.sort((a, b) => b.items - a.items || a.reasonId.localeCompare(b.reasonId));

  const approved = findings.filter((f) => isApproved(f.item.decision));
  const acceptance = ref.reasons.filter((r) => r.kind === 'acceptance').map((r) => {
    const n = approved.filter((f) => usable(f).some((l) => l.reasonId === r.id)).length;
    return { reasonId: r.id, title: r.title, approvedItems: n, shareOfApprovals: round(n / Math.max(1, approved.length)) };
  }).sort((a, b) => b.approvedItems - a.approvedItems);

  const assessedApproved = approved.filter((f) => f.hard.status !== 'not_assessed');
  const criteriaSatisfied = ref.criteria.map((c) => {
    const triggered = assessedApproved.filter((f) => f.hard.results.some((r) => r.criterionId === c.id && (r.status === 'pass' || r.status === 'fail')));
    const passed = triggered.filter((f) => f.hard.results.some((r) => r.criterionId === c.id && r.status === 'pass')).length;
    return { criterionId: c.id, title: c.title, approvedItemsTriggered: triggered.length, passed, passRate: triggered.length ? round(passed / triggered.length) : undefined };
  }).filter((x) => x.approvedItemsTriggered > 0);

  return { rows, acceptance, criteriaSatisfied, itemsWithFeedback: withFeedback.length };
}

export interface MatrixCell { n: number; approvals: number; rate?: number; ci?: [number, number] }
export interface MatrixRow { feature: string; title: string; cells: Record<string, MatrixCell> }

/** Approval rate when each judgment feature is present, by product (items that passed all hard criteria). */
export function probabilityMatrix(findings: ItemFinding[], ref: ReferenceData) {
  const eligible = findings.filter((f) => !isEligible(f, ref));
  const cols: (Product | 'all')[] = [...PRODUCTS, 'all'];
  const cell = (list: ItemFinding[]): MatrixCell => {
    const approvals = list.filter((f) => isApproved(f.item.decision)).length;
    return list.length
      ? { n: list.length, approvals, rate: round(approvals / list.length), ci: wilson(approvals, list.length).map((v) => round(v)) as [number, number] }
      : { n: 0, approvals: 0 };
  };
  const inCol = (f: ItemFinding, c: Product | 'all') => c === 'all' || f.item.product === c;
  const rows: MatrixRow[] = ref.judgmentFeatures.map((jf) => ({
    feature: jf.id, title: jf.title,
    cells: Object.fromEntries(cols.map((c) => [c, cell(eligible.filter((f) => inCol(f, c) && f.features.some((h) => h.featureId === jf.id)))])),
  }));
  rows.push({
    feature: '(none)', title: 'No judgment feature present',
    cells: Object.fromEntries(cols.map((c) => [c, cell(eligible.filter((f) => inCol(f, c) && f.features.length === 0))])),
  });
  rows.push({ feature: '(all)', title: 'All eligible items', cells: Object.fromEntries(cols.map((c) => [c, cell(eligible.filter((f) => inCol(f, c)))])) });
  return { columns: cols, rows };
}
