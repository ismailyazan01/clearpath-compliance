// Writes all audit outputs (owner-only permissions, privilege banner on each) plus a manifest.

import { join } from 'node:path';
import type { AuditResult } from '../pipeline.js';
import { appendAccessLog, banner, prepareSecureDir, writeSecure } from '../privilege.js';
import { toCsv } from '../util/csv.js';
import { sha256 } from '../util/hash.js';
import { renderHtml } from './html.js';
import { INFO_ISSUE_CODES } from '../types.js';

export function writeOutputs(result: AuditResult, outDir: string, accessLogPath: string): { files: string[] } {
  prepareSecureDir(outDir);
  const b = banner(result.authorization);
  const written: { file: string; sha256: string }[] = [];
  const put = (name: string, content: string) => {
    writeSecure(join(outDir, name), content);
    written.push({ file: name, sha256: sha256(content) });
  };

  // Deterministic, machine-readable results (no run timestamp, so re-runs are byte-identical).
  put('findings.json', JSON.stringify({
    privilege: b,
    tool: result.tool,
    authorization: result.authorization,
    asOf: result.config.asOf,
    config: result.config,
    reference: result.reference,
    inputs: result.inputs,
    inputsDigest: result.inputsDigest,
    counts: result.counts,
    verification: result.verification,
    llm: result.llm,
    judgmentModel: result.judgmentModel,
    flags: result.flags,
    findings: result.findings,
  }, null, 2) + '\n');

  put('flags.csv', toCsv(result.flags.map((f) => ({
    ...f,
    evidence: f.evidence.map((e) => `${e.criterionId ?? e.feature}: ${e.quote !== undefined ? `"${e.quote}"` : `MISSING - ${e.missing}`}`),
    exceptions: f.exceptions.map((e) => `${e.kind} (${e.source}): ${e.quote}`),
  })), ['tier', 'itemId', 'kind', 'disposition', 'live', 'reviewer', 'decisionDate', 'product', 'offerType', 'channel', 'summary', 'failedCriteria', 'pObserved', 'evidence', 'exceptions'], b));

  put('approved-not-assessed.csv', toCsv(result.notAssessedApprovals.map((f) => ({
    itemId: f.item.id, reviewer: f.item.reviewer, decisionDate: f.item.decisionDate, product: f.item.product,
    channel: f.item.channel, live: f.item.live, reason: f.hard.notAssessedReason, source: `${f.item.source.file}${f.item.source.sheet ? `/${f.item.source.sheet}` : ''}#${f.item.source.row}`,
  })), ['itemId', 'reviewer', 'decisionDate', 'product', 'channel', 'live', 'reason', 'source'], b));

  put('reasons.csv', toCsv(result.reasons.rows as unknown as Record<string, unknown>[],
    ['reasonId', 'title', 'kind', 'items', 'rejectedItems', 'approvedAfterRevision', 'shareOfItemsWithFeedback', 'corroborationBase', 'corroborated', 'corroborationRate', 'llmLabels'], b));
  put('acceptance-reasons.csv', toCsv(result.reasons.acceptance, ['reasonId', 'title', 'approvedItems', 'shareOfApprovals'], b));

  const mrows: Record<string, unknown>[] = [];
  for (const r of result.matrix.rows) for (const c of result.matrix.columns) {
    const cell = r.cells[c];
    mrows.push({ feature: r.feature, title: r.title, product: c, n: cell.n, approvals: cell.approvals, approvalRate: cell.rate, ciLow: cell.ci?.[0], ciHigh: cell.ci?.[1] });
  }
  put('probability-matrix.csv', toCsv(mrows, ['feature', 'title', 'product', 'n', 'approvals', 'approvalRate', 'ciLow', 'ciHigh'], b));
  put('model-coefficients.csv', toCsv(result.judgmentModel.coefficients, ['feature', 'weight', 'oddsMultiplier'], b));

  put('reviewer-consistency.csv', toCsv(result.reviewers.summary as unknown as Record<string, unknown>[],
    ['reviewer', 'decided', 'approvals', 'approvalRate', 'hardAssessedApprovals', 'hardFailApprovals', 'hardFailApprovalRate', 'teamHardFailApprovalRate', 'hardFailZ', 'hardFailOutlier', 'judgmentFlags'], b));
  put('reviewer-feature-consistency.csv', toCsv(result.reviewers.byFeature.map((r) => ({ ...r, ciLow: r.ci[0], ciHigh: r.ci[1] })),
    ['reviewer', 'feature', 'n', 'approvals', 'rate', 'ciLow', 'ciHigh', 'othersN', 'othersRate', 'z', 'finding'], b));
  put('suggested-rules.csv', toCsv(result.suggestions as unknown as Record<string, unknown>[], ['type', 'target', 'evidence', 'suggestion'], b));

  put('clean-labels.csv', toCsv(result.findings.filter((f) => f.labelStatus !== 'no_decision').map((f) => ({
    itemId: f.item.id, decision: f.item.decision, decisionDate: f.item.decisionDate, product: f.item.product,
    offerType: f.item.offerType, channel: f.item.channel, policyPeriod: f.policyPeriod, labelStatus: f.labelStatus,
    useForBacktest: f.labelStatus === 'clean' ? 'yes' : 'no',
    hardStatus: f.hard.status, failedCriteria: f.hard.failedCriteria, features: f.features.map((h) => h.featureId),
    reasons: [...new Set(f.reasons.filter((l) => l.verification !== 'incorrect').map((l) => l.reasonId))],
  })), ['itemId', 'decision', 'decisionDate', 'product', 'offerType', 'channel', 'policyPeriod', 'labelStatus', 'useForBacktest', 'hardStatus', 'failedCriteria', 'features', 'reasons'], b));

  put('data-quality.csv', toCsv(result.issues.map((i) => ({
    severity: INFO_ISSUE_CODES.has(i.code) ? 'info' : 'warning',
    code: i.code, itemId: i.itemId, file: i.source?.file, sheet: i.source?.sheet, row: i.source?.row, message: i.message,
  })), ['severity', 'code', 'itemId', 'file', 'sheet', 'row', 'message'], b));

  put('report.html', renderHtml(result));

  const runAt = new Date().toISOString();
  const manifest = {
    privilege: b,
    tool: result.tool,
    runAt,
    asOf: result.config.asOf,
    authorization: result.authorization,
    config: result.config,
    reference: result.reference,
    inputs: result.inputs,
    inputsDigest: result.inputsDigest,
    outputs: written,
    counts: result.counts,
    note: 'Re-running with the same inputs, reference data and config reproduces every output byte-for-byte except this manifest (runAt).',
  };
  put('manifest.json', JSON.stringify(manifest, null, 2) + '\n');

  appendAccessLog(accessLogPath, {
    at: runAt, action: 'audit_run', demo: result.authorization.demo,
    counsel: result.authorization.counsel, matter: result.authorization.matter, requestedBy: result.authorization.requestedBy,
    outputs: [outDir], inputsDigest: result.inputsDigest,
  });
  return { files: written.map((w) => w.file) };
}
