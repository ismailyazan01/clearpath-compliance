// End-to-end: generate the synthetic demo, run the full audit twice, and check it against the answer key.
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateDemo } from '../src/demo/generate.js';
import { DEFAULT_CONFIG, runAudit, type AuditResult } from '../src/pipeline.js';
import { writeOutputs } from '../src/report/write.js';
import { AuthorizationError } from '../src/privilege.js';
import { REF_DIR, tmp } from './helpers.js';

const root = tmp();
const demo = join(root, 'demo');
const inputs = () => ({
  trackers: [join(demo, 'tracker.xlsx')], emailDir: join(demo, 'emails'), copyDir: join(demo, 'copy'),
  linksFile: join(demo, 'manual-links.csv'), referenceDir: REF_DIR,
});
const config = { ...DEFAULT_CONFIG, asOf: '2026-12-01' };
let result: AuditResult;
let key: { planted: { id: string; case: string; expect?: string; tier?: string; criteria?: string[] }[]; truth: Record<string, { finalDefects: string[] }> };

beforeAll(async () => {
  await generateDemo(demo, 20261201, REF_DIR);
  key = JSON.parse(readFileSync(join(demo, 'answer-key.json'), 'utf8'));
  result = await runAudit(inputs(), config, { demo: true });
  writeOutputs(result, join(root, 'run1'), join(root, 'access-log.jsonl'));
}, 120_000);

describe('demo audit against the answer key', () => {
  it('matches the true hard-rule defects of every decided, assessable item', () => {
    let compared = 0;
    const mismatches: string[] = [];
    for (const f of result.findings) {
      if (!['approved', 'approved_with_conditions', 'rejected'].includes(f.item.decision) || f.hard.status === 'not_assessed') continue;
      const truth = key.truth[f.item.id];
      if (!truth) continue;
      compared++;
      const a = [...truth.finalDefects].sort().join(',');
      const b = [...f.hard.failedCriteria].sort().join(',');
      if (a !== b) mismatches.push(`${f.item.id}: truth=[${a}] got=[${b}]`);
    }
    expect(compared).toBeGreaterThan(2000);
    expect(mismatches).toEqual([]);
  });

  it('finds every planted case', () => {
    const byId = new Map(result.findings.map((f) => [f.item.id, f]));
    const failures: string[] = [];
    for (const p of key.planted) {
      if (!p.expect) continue;
      const f = byId.get(p.id)!;
      const fl = result.flags.filter((x) => x.itemId === p.id);
      const checks: Record<string, () => boolean> = {
        hard_flag: () => fl.some((x) => x.kind === 'hard_rule_approval' && x.disposition === 'open' && (!p.tier || x.tier === p.tier) && (p.criteria ?? []).every((c) => x.failedCriteria.includes(c))),
        documented_exception: () => fl.some((x) => x.kind === 'hard_rule_approval' && x.disposition === 'documented_exception_verify'),
        no_flag: () => fl.length === 0 && f.hard.status === 'pass',
        judgment_approved: () => fl.some((x) => x.kind === 'approved_against_pattern'),
        judgment_rejected: () => fl.some((x) => x.kind === 'rejected_against_pattern'),
        not_assessed: () => f.hard.status === 'not_assessed',
      };
      const ok = checks[p.expect]?.();
      if (!ok) failures.push(`${p.case} (${p.id})`);
    }
    expect(failures).toEqual([]);
  });

  it('puts live hard-rule approvals first and never clears a documented exception', () => {
    expect(result.flags[0].tier).toBe('critical');
    expect(['live', 'possibly_live']).toContain(result.flags[0].live);
    const doc = result.flags.filter((f) => f.disposition === 'documented_exception_verify');
    expect(doc.length).toBeGreaterThan(0);
    expect(doc.every((f) => f.exceptions.length > 0 && f.tier !== 'low')).toBe(true);
  });

  it('detects the planted reviewer drift', () => {
    const tom = result.reviewers.summary.find((r) => r.reviewer === 'Tom Becker')!;
    expect(tom.hardFailOutlier).toBe(true);
    expect(result.reviewers.byFeature.some((r) => r.reviewer === 'Rosa Diaz' && r.feature === 'J-SUPERLATIVE' && r.finding === 'looser')).toBe(true);
  });

  it('quotes evidence verbatim from the copy', () => {
    for (const fl of result.flags.filter((f) => f.kind === 'hard_rule_approval')) {
      const copy = result.findings.find((f) => f.item.id === fl.itemId)!.item.copyText!;
      for (const e of fl.evidence) {
        if (e.quote !== undefined) expect(copy).toContain(e.quote);
        else expect(e.missing).toBeTruthy();
      }
    }
  });
});

describe('reproducibility and privilege controls', () => {
  it('produces byte-identical outputs on a re-run (except the manifest timestamp)', async () => {
    const again = await runAudit(inputs(), config, { demo: true });
    writeOutputs(again, join(root, 'run2'), join(root, 'access-log.jsonl'));
    const files = readdirSync(join(root, 'run1')).filter((f) => f !== 'manifest.json').sort();
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(readFileSync(join(root, 'run2', f)), f).toEqual(readFileSync(join(root, 'run1', f)));
    const m1 = JSON.parse(readFileSync(join(root, 'run1', 'manifest.json'), 'utf8'));
    const m2 = JSON.parse(readFileSync(join(root, 'run2', 'manifest.json'), 'utf8'));
    expect(m2.outputs).toEqual(m1.outputs);
    expect(m2.inputsDigest).toBe(m1.inputsDigest);
  }, 120_000);

  it('writes outputs owner-only and logs every run', () => {
    expect(statSync(join(root, 'run1')).mode & 0o777).toBe(0o700);
    for (const f of readdirSync(join(root, 'run1'))) expect(statSync(join(root, 'run1', f)).mode & 0o777, f).toBe(0o600);
    const log = readFileSync(join(root, 'access-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(log[0]).toMatchObject({ action: 'audit_run', demo: true });
  });

  it('labels every output', () => {
    for (const f of readdirSync(join(root, 'run1'))) {
      const text = readFileSync(join(root, 'run1', f), 'utf8');
      expect(text, f).toContain('DEMO - SYNTHETIC DATA ONLY');
    }
  });

  it('refuses real data without a directing attorney and matter', async () => {
    await expect(runAudit(inputs(), config, { demo: false })).rejects.toBeInstanceOf(AuthorizationError);
    await expect(runAudit(inputs(), config, { demo: false, counsel: 'A. Attorney' })).rejects.toThrow(/--matter/);
  });
});

describe('CSV tracker with messy headers, under counsel direction', () => {
  it('imports, checks and labels a small CSV tracker', async () => {
    const dir = tmp();
    const csv = [
      'ClearPath marketing review log',
      'Request #,Date Submitted,Requester,Channel,Product,Offer Type,Reviewer,Status,Decision Date,Notes,Final Copy',
      '2025-0001,7/1/25,Ana,Paid Social - Meta,Personal Loan,Product,Priya Shah,Approved,7/3/25,,Rates as low as 8.49% APR.',
      '2025-0002,7/2/25,Ana,Email,Personal Loan,Product,Priya Shah,Rejected,7/5/25,Needs the full APR range.,Rates as low as 8.49% APR.',
      '2025-0003,7/2/25,Ana,Email,Personal Loan,Product,Priya Shah,Approved,7/5/25,,"Fixed rates from 8.49% to 35.99% APR. Unsubscribe. ClearPath Financial, 100 Example Plaza, Suite 400, Austin, TX 78701"',
      '2025-0004,7/9/25,Ana,Email,Personal Loan,Product,Priya Shah,Pending,,,',
    ].join('\n');
    writeFileSync(join(dir, 'tracker.csv'), csv);
    const auth = { demo: false, counsel: 'A. Attorney', matter: 'M-2026-014' };
    const r = await runAudit({ trackers: [join(dir, 'tracker.csv')], referenceDir: REF_DIR }, { ...config, asOf: '2025-08-01' }, auth);
    const byId = new Map(r.findings.map((f) => [f.item.id, f]));
    expect(byId.get('2025-0001')!.hard.failedCriteria).toContain('PL-01');
    expect(byId.get('2025-0002')!.reasons.map((l) => l.reasonId)).toContain('R-APR-RANGE');
    expect(byId.get('2025-0003')!.hard.status).toBe('pass');
    expect(byId.get('2025-0004')!.item.decision).toBe('pending');
    expect(r.flags.map((f) => f.itemId)).toEqual(['2025-0001']);
    writeOutputs(r, join(dir, 'out'), join(dir, 'access-log.jsonl'));
    expect(readFileSync(join(dir, 'out', 'report.html'), 'utf8')).toContain('Prepared at the direction of counsel (A. Attorney) for matter M-2026-014');
  });
});
