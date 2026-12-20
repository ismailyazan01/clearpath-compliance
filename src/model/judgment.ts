// Consistency model for JUDGMENT calls (overall impression, borderline wording). Hard criteria are
// handled separately as all-or-nothing rules; this model only sees items that passed every hard
// criterion. It estimates how likely an approval was given the judgment features present and the
// context (product, offer type, channel, policy period), scoring each item with a model that never
// saw that item (k-fold out-of-fold prediction). A decision is flagged only when it was very
// unlikely under the team's own pattern AND enough comparable cases exist.

import type { ItemFinding, JudgmentScore, ReferenceData } from '../types.js';
import { CHANNELS, PRODUCTS } from '../types.js';
import { stableBucket } from '../util/hash.js';
import { round, wilson } from '../util/stats.js';
import { fitLogistic, predict } from './logistic.js';
import { isApproved } from '../import/normalize.js';

export interface JudgmentConfig { alpha: number; minSupport: number; folds: number; l2: number }

export interface ModelRow { finding: ItemFinding; x: number[]; y: number; fold: number; featureSet: string[] }

export interface JudgmentModelReport {
  eligible: number;
  featureNames: string[];
  coefficients: { feature: string; weight: number; oddsMultiplier: number }[];
  baseApprovalRate: number;
  folds: number;
}

export function isEligible(f: ItemFinding, ref: ReferenceData): string | undefined {
  const d = f.item.decision;
  if (!(isApproved(d) || d === 'rejected')) return 'No final decision';
  if (f.hard.status !== 'pass') return f.hard.status === 'fail' ? 'Hard criterion failed (handled by the hard-rule check)' : 'Hard criteria not assessed';
  if (f.exceptions.some((e) => e.kind !== 'conditional')) return 'Documented exception (excluded from the norm)';
  // The model covers wording decisions. A rejection with a recorded non-wording reason (layout,
  // landing page, fair lending, missing information) is explained by something the copy cannot show.
  if (d === 'rejected') {
    const process = new Set(ref.reasons.filter((r) => r.kind === 'process').map((r) => r.id));
    const why = f.reasons.filter((l) => l.verification !== 'incorrect' && process.has(l.reasonId)).map((l) => l.reasonId);
    if (why.length) return `Rejected for a recorded non-wording reason (${[...new Set(why)].join(', ')})`;
  }
  if (!f.policyPeriod) return 'No policy period for the decision date';
  return undefined;
}

export function buildDesign(findings: ItemFinding[], ref: ReferenceData, folds: number) {
  const featureIds = ref.judgmentFeatures.map((f) => f.id);
  const products = PRODUCTS.slice(1);           // personal_loan is the reference level
  const channels = CHANNELS.filter((c) => c !== 'email');
  const periods = ref.policyPeriods.map((p) => p.id).slice(1);
  const names = ['(intercept)', ...featureIds, ...products.map((p) => `product=${p}`), 'offer=prequalification',
    ...channels.map((c) => `channel=${c}`), ...periods.map((p) => `period=${p}`)];
  const rows: ModelRow[] = [];
  for (const f of findings) {
    if (isEligible(f, ref)) continue;
    const present = new Set(f.features.map((h) => h.featureId));
    const x = [1,
      ...featureIds.map((id) => (present.has(id) ? 1 : 0)),
      ...products.map((p) => (f.item.product === p ? 1 : 0)),
      f.item.offerType === 'prequalification' ? 1 : 0,
      ...channels.map((c) => (f.item.channel === c ? 1 : 0)),
      ...periods.map((p) => (f.policyPeriod === p ? 1 : 0)),
    ];
    rows.push({ finding: f, x, y: isApproved(f.item.decision) ? 1 : 0, fold: stableBucket(f.item.id, folds), featureSet: [...present].sort() });
  }
  return { names, featureIds, rows };
}

export function scoreJudgment(findings: ItemFinding[], ref: ReferenceData, cfg: JudgmentConfig): JudgmentModelReport {
  const { names, featureIds, rows } = buildDesign(findings, ref, cfg.folds);
  for (const f of findings) {
    const why = isEligible(f, ref);
    if (why) f.judgment = { eligible: false, ineligibleReason: why, flagged: false, insufficientData: false };
  }
  for (let k = 0; k < cfg.folds; k++) {
    const train = rows.filter((r) => r.fold !== k);
    const test = rows.filter((r) => r.fold === k);
    if (test.length === 0) continue;
    const w = train.length ? fitLogistic(train.map((r) => r.x), train.map((r) => r.y), { l2: cfg.l2 }) : names.map(() => 0);
    for (const r of test) r.finding.judgment = score(r, train, w, names, featureIds, k, cfg);
  }
  const wAll = rows.length ? fitLogistic(rows.map((r) => r.x), rows.map((r) => r.y), { l2: cfg.l2 }) : names.map(() => 0);
  return {
    eligible: rows.length,
    featureNames: names,
    coefficients: names.map((feature, j) => ({ feature, weight: round(wAll[j]), oddsMultiplier: round(Math.exp(wAll[j])) })),
    baseApprovalRate: rows.length ? rows.reduce((a, r) => a + r.y, 0) / rows.length : 0,
    folds: cfg.folds,
  };
}

function score(r: ModelRow, train: ModelRow[], w: number[], names: string[], featureIds: string[], fold: number, cfg: JudgmentConfig): JudgmentScore {
  const it = r.finding.item;
  const pApprove = predict(w, r.x);
  const approved = r.y === 1;
  const pObserved = approved ? pApprove : 1 - pApprove;
  const sameProduct = train.filter((t) => t.finding.item.product === it.product);
  const featureSupport = r.featureSet.map((fid) => sameProduct.filter((t) => t.featureSet.includes(fid)).length);
  const minFeatureSupport = featureSupport.length ? Math.min(...featureSupport) : sameProduct.length;
  const segmentSupport = sameProduct.filter((t) => t.finding.item.offerType === it.offerType).length;
  const ok = minFeatureSupport >= cfg.minSupport && segmentSupport >= cfg.minSupport;
  const comparableRows = sameProduct.filter((t) => t.featureSet.join('|') === r.featureSet.join('|'));
  const approvals = comparableRows.reduce((a, t) => a + t.y, 0);
  const contributions = names
    .map((feature, j) => ({ feature, weight: round(w[j] * r.x[j]) }))
    .filter((c) => c.weight !== 0 && featureIds.includes(c.feature))
    .sort((a, b) => (approved ? a.weight - b.weight : b.weight - a.weight));
  const unlikely = pObserved < cfg.alpha;
  return {
    eligible: true, fold,
    pApprove: round(pApprove), pObserved: round(pObserved),
    support: { minFeatureSupport, segmentSupport, ok },
    contributions,
    comparable: {
      n: comparableRows.length, approvals,
      rate: comparableRows.length ? round(approvals / comparableRows.length) : 0,
      ci: wilson(approvals, comparableRows.length).map((v) => round(v)) as [number, number],
    },
    flagged: unlikely && ok,
    direction: unlikely ? (approved ? 'approved_against_pattern' : 'rejected_against_pattern') : undefined,
    insufficientData: unlikely && !ok,
  };
}
