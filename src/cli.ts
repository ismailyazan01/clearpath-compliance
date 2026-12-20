#!/usr/bin/env node
// Command-line entry point.
//   audit          run the historical consistency audit
//   sample         export a stratified sample of reason labels for human verification
//   generate-demo  write the synthetic demo dataset (planted inconsistencies + answer key)

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, runAudit, type AuditConfig } from './pipeline.js';
import { writeOutputs } from './report/write.js';
import { AuthorizationError, appendAccessLog, prepareSecureDir, writeSecure } from './privilege.js';
import { buildVerificationSample, SAMPLE_COLUMNS } from './categorize/verify.js';
import { toCsv } from './util/csv.js';
import { loadReference } from './reference/load.js';
import { generateDemo } from './demo/generate.js';
import type { ItemFinding } from './types.js';

// Exit quietly when output is piped into a command that closes early (e.g. `| head`).
process.stdout.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_REFERENCE = join(ROOT, 'reference', 'default');

const HELP = `ClearPath historical consistency audit

Usage:
  cli audit --tracker <file.xlsx|csv> [--tracker ...] --out <dir> --as-of YYYY-MM-DD
            (--counsel "<attorney>" --matter "<ref>" | --demo)
            [--emails <dir>] [--copy <dir>] [--links <manual-links.csv>] [--reference <dir>]
            [--verification <sample.csv>] [--requested-by "<name>"] [--access-log <file>]
            [--alpha 0.05] [--min-support 30] [--folds 5] [--default-year 2026]
            [--llm none|ollama --llm-model <name> --llm-url http://127.0.0.1:11434]
  cli sample --findings <run>/findings.json --out <file.csv> [--per-reason 10] [--access-log <file>]
  cli generate-demo --out <dir> [--seed 20261201]

Real data requires --counsel and --matter; outputs are labeled privileged, written owner-only,
and every run is appended to the access log (default: <out>/../access-log.jsonl).`;

function num(v: string | undefined, name: string, def: number): number {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number`);
  return n;
}

async function audit(argv: string[]) {
  const { values } = parseArgs({
    args: argv, allowPositionals: false,
    options: {
      tracker: { type: 'string', multiple: true }, emails: { type: 'string' }, copy: { type: 'string' },
      links: { type: 'string' }, reference: { type: 'string' }, verification: { type: 'string' },
      out: { type: 'string' }, 'as-of': { type: 'string' }, counsel: { type: 'string' }, matter: { type: 'string' },
      'requested-by': { type: 'string' }, demo: { type: 'boolean' }, 'access-log': { type: 'string' },
      alpha: { type: 'string' }, 'min-support': { type: 'string' }, folds: { type: 'string' }, 'default-year': { type: 'string' },
      llm: { type: 'string' }, 'llm-model': { type: 'string' }, 'llm-url': { type: 'string' },
    },
  });
  if (!values.out) throw new Error('--out is required');
  if (!values['as-of']) throw new Error('--as-of is required (the date live status is judged against; recorded for reproducibility)');
  const llmProvider = (values.llm ?? 'none') as 'none' | 'ollama';
  if (llmProvider !== 'none' && llmProvider !== 'ollama') throw new Error('--llm must be none or ollama');
  const config: AuditConfig = {
    ...DEFAULT_CONFIG,
    asOf: values['as-of'],
    alpha: num(values.alpha, 'alpha', DEFAULT_CONFIG.alpha),
    minSupport: num(values['min-support'], 'min-support', DEFAULT_CONFIG.minSupport),
    folds: num(values.folds, 'folds', DEFAULT_CONFIG.folds),
    defaultYear: values['default-year'] ? num(values['default-year'], 'default-year', 0) : undefined,
    llm: { provider: llmProvider, model: values['llm-model'], url: values['llm-url'] },
  };
  const auth = { demo: !!values.demo, counsel: values.counsel, matter: values.matter, requestedBy: values['requested-by'] };
  const result = await runAudit({
    trackers: values.tracker ?? [], emailDir: values.emails, copyDir: values.copy, linksFile: values.links,
    referenceDir: values.reference ?? DEFAULT_REFERENCE, verificationFile: values.verification,
  }, config, auth);
  const out = resolve(values.out);
  const log = values['access-log'] ? resolve(values['access-log']) : join(dirname(out), 'access-log.jsonl');
  const { files } = writeOutputs(result, out, log);
  const c = result.counts;
  console.log(`Audit complete: ${c.items} items imported, ${c.decided} decided.`);
  console.log(`  Approved despite a hard-rule failure: ${c.hardRuleApprovals} (${c.hardRuleApprovalsOpen} open, ${c.critical} critical: live or possibly live)`);
  console.log(`  Approved against the team pattern: ${c.approvedAgainstPattern}; rejected against pattern: ${c.rejectedAgainstPattern}`);
  console.log(`  Approved items not assessable: ${c.notAssessedApprovals}; data-quality warnings: ${c.dataWarnings} (plus ${c.dataIssues - c.dataWarnings} recorded assumptions)`);
  console.log(`Outputs (owner-only) in ${out}: ${files.join(', ')}`);
  console.log(`Access log: ${log}`);
}

function sample(argv: string[]) {
  const { values } = parseArgs({
    args: argv, options: {
      findings: { type: 'string' }, out: { type: 'string' }, 'per-reason': { type: 'string' },
      reference: { type: 'string' }, 'access-log': { type: 'string' },
    },
  });
  if (!values.findings || !values.out) throw new Error('--findings and --out are required');
  const data = JSON.parse(readFileSync(values.findings, 'utf8')) as {
    privilege: string; authorization: { demo: boolean; counsel?: string; matter?: string }; findings: ItemFinding[]; reference: { dir: string };
  };
  const ref = loadReference(values.reference ?? data.reference?.dir ?? DEFAULT_REFERENCE);
  const titles = new Map(ref.reasons.map((r) => [r.id, r.title]));
  const rows = buildVerificationSample(data.findings, titles, num(values['per-reason'], 'per-reason', 10));
  const out = resolve(values.out);
  prepareSecureDir(dirname(out));
  writeSecure(out, toCsv(rows, SAMPLE_COLUMNS, data.privilege));
  const log = values['access-log'] ? resolve(values['access-log']) : join(dirname(resolve(values.findings)), '..', 'access-log.jsonl');
  appendAccessLog(log, { action: 'verification_sample_export', demo: data.authorization.demo, counsel: data.authorization.counsel, matter: data.authorization.matter, outputs: [out] });
  console.log(`Wrote ${rows.length} labels to ${out}. Fill in is_correct (Y/N) and re-run the audit with --verification ${values.out}`);
}

async function demo(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { out: { type: 'string' }, seed: { type: 'string' } } });
  if (!values.out) throw new Error('--out is required');
  const res = await generateDemo(resolve(values.out), num(values.seed, 'seed', 20261201), DEFAULT_REFERENCE);
  console.log(`Synthetic demo written to ${values.out}: ${res.items} tracker rows, ${res.emails} emails, ${res.copyFiles} copy files.`);
  console.log(`Answer key (planted cases) in ${join(values.out, 'answer-key.json')}. Not an audit input.`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'audit') await audit(rest);
    else if (cmd === 'sample') sample(rest);
    else if (cmd === 'generate-demo') await demo(rest);
    else { console.log(HELP); if (cmd && cmd !== 'help' && cmd !== '--help') process.exitCode = 2; }
  } catch (e) {
    console.error(e instanceof AuthorizationError ? `Not authorized: ${e.message}` : `Error: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

void main();
