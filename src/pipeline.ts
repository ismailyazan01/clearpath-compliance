// Orchestrates the historical consistency audit:
//   1. import trackers (+ copy text, + email threads)
//   2. sort reviewer feedback into fixed reasons with quoted evidence (deterministic; optional local LLM adds)
//   3. hard-rule check: approved items failing any hard criterion (rules in effect on the decision date)
//   4. judgment model: decisions very unlikely under the team's own pattern, with minimum support
//   5. documented exceptions change disposition, never silently clear
//   6. outputs: prioritized review list (live first), reviewer consistency, cleaned labels, suggested rules

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { DataIssue, Flag, HistoricalItem, ItemFinding, ReferenceData } from './types.js';
import { INFO_ISSUE_CODES } from './types.js';
import { loadReference } from './reference/load.js';
import { JUDGMENT_DEFAULTS } from './model/defaults.js';
import { policyPeriodAt } from './reference/lookup.js';
import { importTrackers } from './import/tracker.js';
import { attachCopy } from './import/copy.js';
import { linkEmails, parseEmailDir } from './import/email.js';
import { evaluateItem } from './checks/hard.js';
import { categorizeDeterministic } from './categorize/feedback.js';
import { categorizeWithLlm, newLlmStats, ollamaClassifier, type Classifier, type LlmConfig, type LlmStats } from './categorize/llm.js';
import { applyVerification, type VerificationSummary } from './categorize/verify.js';
import { scoreJudgment, type JudgmentModelReport } from './model/judgment.js';
import { detectExceptions, isClearingException } from './analysis/exceptions.js';
import { buildFlags } from './analysis/flags.js';
import { reviewerConsistency } from './analysis/reviewers.js';
import { probabilityMatrix, topReasons } from './analysis/reasons.js';
import { suggestRules, type Suggestion } from './analysis/suggestions.js';
import { overview } from './analysis/overview.js';
import { isApproved, isDecided } from './import/normalize.js';
import { sha256 } from './util/hash.js';
import { parseCsv } from './util/csv.js';
import { isIsoDate } from './util/dates.js';
import { validateAuthorization, type Authorization } from './privilege.js';

export const TOOL = { name: 'clearpath-consistency-audit', version: '1.0.0' };

export interface AuditInputs {
  trackers: string[];
  emailDir?: string;
  copyDir?: string;
  linksFile?: string;
  referenceDir: string;
  verificationFile?: string;
}

export interface AuditConfig {
  asOf: string;
  defaultYear?: number;
  alpha: number;          // flag a decision when the model gave it probability below this
  minSupport: number;     // minimum comparable cases before the model may flag
  folds: number;
  l2: number;
  reviewerMinN: number;
  reviewerZ: number;
  suggestionMinN: number;
  llm: LlmConfig;
}

export const DEFAULT_CONFIG: Omit<AuditConfig, 'asOf'> = {
  ...JUDGMENT_DEFAULTS,
  reviewerMinN: 15, reviewerZ: 2.58, suggestionMinN: 30,
  llm: { provider: 'none' },
};

export interface InputDigest { path: string; sha256: string; bytes: number; files?: number }

export interface AuditResult {
  tool: typeof TOOL;
  config: AuditConfig;
  authorization: Authorization;
  reference: Pick<ReferenceData, 'version' | 'sha256' | 'files' | 'dir'>;
  inputs: InputDigest[];
  inputsDigest: string;
  findings: ItemFinding[];
  flags: Flag[];
  notAssessedApprovals: ItemFinding[];
  issues: DataIssue[];
  unlinkedEmails: string[];
  overview: ReturnType<typeof overview>;
  judgmentModel: JudgmentModelReport;
  reasons: ReturnType<typeof topReasons>;
  matrix: ReturnType<typeof probabilityMatrix>;
  reviewers: ReturnType<typeof reviewerConsistency>;
  suggestions: Suggestion[];
  verification: VerificationSummary;
  llm: { provider: string; model?: string; stats?: LlmStats };
  counts: Record<string, number>;
}

export function digestPath(path: string): InputDigest {
  const abs = resolve(path);
  if (statSync(abs).isDirectory()) {
    const parts: string[] = [];
    let bytes = 0;
    let files = 0;
    const walk = (d: string) => {
      for (const name of readdirSync(d).sort()) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else { const buf = readFileSync(p); bytes += buf.length; files++; parts.push(`${relative(abs, p)}:${sha256(buf)}`); }
      }
    };
    walk(abs);
    return { path, sha256: sha256(parts.join('\n')), bytes, files };
  }
  const buf = readFileSync(abs);
  return { path, sha256: sha256(buf), bytes: buf.length };
}

export async function runAudit(
  inputs: AuditInputs, config: AuditConfig, auth: Authorization, opts: { classifier?: Classifier } = {},
): Promise<AuditResult> {
  validateAuthorization(auth);
  if (!isIsoDate(config.asOf)) throw new Error(`--as-of must be YYYY-MM-DD, got ${config.asOf}`);
  if (inputs.trackers.length === 0) throw new Error('At least one --tracker file is required');
  for (const p of [...inputs.trackers, inputs.emailDir, inputs.copyDir, inputs.linksFile, inputs.verificationFile]) {
    if (p && !existsSync(p)) throw new Error(`Input not found: ${p}`);
  }
  const ref = loadReference(inputs.referenceDir);

  const digests = [...inputs.trackers, inputs.emailDir, inputs.copyDir, inputs.linksFile, inputs.verificationFile]
    .filter((p): p is string => !!p).map(digestPath);
  const inputsDigest = sha256(digests.map((d) => `${d.path}:${d.sha256}`).join('\n'));

  // 1. Import
  const imp = await importTrackers(inputs.trackers, { asOf: config.asOf, defaultYear: config.defaultYear });
  const items = imp.items;
  const issues: DataIssue[] = [...imp.issues];
  issues.push(...attachCopy(items, inputs.copyDir));
  let unlinkedEmails: string[] = [];
  if (inputs.emailDir) {
    const parsed = await parseEmailDir(inputs.emailDir);
    issues.push(...parsed.issues);
    const linked = linkEmails(parsed.emails, items, ref.company, inputs.linksFile ? readFileSync(inputs.linksFile, 'utf8') : undefined);
    issues.push(...linked.issues);
    unlinkedEmails = linked.unlinked;
  }

  // 2-3, 5. Per-item evaluation
  const classifier = opts.classifier ?? (config.llm.provider === 'ollama' ? ollamaClassifier(config.llm) : undefined);
  const llmStats = classifier ? newLlmStats() : undefined;
  const findings: ItemFinding[] = [];
  for (const it of items) {
    const { hard, analysis } = evaluateItem(it, ref);
    const reasons = categorizeDeterministic(it, ref);
    if (classifier && llmStats) reasons.push(...(await categorizeWithLlm(it, ref, reasons, classifier, llmStats)));
    findings.push({
      item: stripItem(it),
      hard,
      features: analysis?.features ?? [],
      reasons,
      exceptions: detectExceptions(it, ref),
      judgment: { eligible: false, flagged: false, insufficientData: false },
      policyPeriod: it.decisionDate ? policyPeriodAt(ref, it.decisionDate)?.id : undefined,
      labelStatus: 'clean',
    });
  }

  const verification = applyVerification(findings, inputs.verificationFile ? parseCsv(readFileSync(inputs.verificationFile, 'utf8')) : undefined);

  // 4. Judgment consistency model
  const judgmentModel = scoreJudgment(findings, ref, { alpha: config.alpha, minSupport: config.minSupport, folds: config.folds, l2: config.l2 });

  // 6. Outputs
  for (const f of findings) f.labelStatus = labelStatus(f);
  const flags = buildFlags(findings, ref);
  const notAssessedApprovals = findings.filter((f) => isApproved(f.item.decision) && f.hard.status === 'not_assessed');
  const reasons = topReasons(findings, ref);
  const matrix = probabilityMatrix(findings, ref);
  const reviewers = reviewerConsistency(findings, ref, { minN: config.reviewerMinN, z: config.reviewerZ });
  const suggestions = suggestRules(matrix, reasons.rows, reasons.itemsWithFeedback, reviewers.byFeature, ref, config.suggestionMinN);

  const counts: Record<string, number> = {
    items: findings.length,
    decided: findings.filter((f) => isDecided(f.item.decision)).length,
    approved: findings.filter((f) => isApproved(f.item.decision)).length,
    rejected: findings.filter((f) => f.item.decision === 'rejected').length,
    hardRuleApprovals: flags.filter((f) => f.kind === 'hard_rule_approval').length,
    hardRuleApprovalsOpen: flags.filter((f) => f.kind === 'hard_rule_approval' && f.disposition === 'open').length,
    critical: flags.filter((f) => f.tier === 'critical').length,
    approvedAgainstPattern: flags.filter((f) => f.kind === 'approved_against_pattern').length,
    rejectedAgainstPattern: flags.filter((f) => f.kind === 'rejected_against_pattern').length,
    documentedExceptions: flags.filter((f) => f.disposition === 'documented_exception_verify').length,
    insufficientDataUnlikely: findings.filter((f) => f.judgment.insufficientData).length,
    notAssessedApprovals: notAssessedApprovals.length,
    modelEligible: judgmentModel.eligible,
    reasonLabels: findings.reduce((a, f) => a + f.reasons.length, 0),
    emailsUnlinked: unlinkedEmails.length,
    dataIssues: issues.length,
    dataWarnings: issues.filter((i) => !INFO_ISSUE_CODES.has(i.code)).length,
  };

  return {
    tool: TOOL, config, authorization: auth,
    reference: { version: ref.version, sha256: ref.sha256, files: ref.files, dir: inputs.referenceDir },
    inputs: digests, inputsDigest,
    findings, flags, notAssessedApprovals, issues, unlinkedEmails,
    overview: overview(findings), judgmentModel, reasons, matrix, reviewers, suggestions, verification,
    llm: { provider: config.llm.provider, model: config.llm.model, stats: llmStats },
    counts,
  };
}

function stripItem(it: HistoricalItem): ItemFinding['item'] {
  const { raw: _raw, emails, ...rest } = it;
  const compliance = emails.filter((e) => e.isCompliance);
  return { ...rest, emailFiles: emails.map((e) => e.file), lastComplianceEmail: compliance[compliance.length - 1]?.file };
}

function labelStatus(f: ItemFinding): ItemFinding['labelStatus'] {
  const d = f.item.decision;
  if (!isDecided(d)) return 'no_decision';
  if (f.hard.status === 'not_assessed') return 'not_assessed';
  const documented = f.exceptions.some(isClearingException);
  if (isApproved(d) && f.hard.status === 'fail') return documented ? 'documented_exception' : 'inconsistent_hard';
  if (f.judgment.flagged) return documented ? 'documented_exception' : 'inconsistent_judgment';
  if (documented && f.judgment.ineligibleReason?.startsWith('Documented exception')) return 'documented_exception';
  return 'clean';
}
