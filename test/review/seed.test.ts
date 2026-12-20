import { describe, expect, it } from 'vitest';
import { generateSeed } from '../../src/review/demo/seed.js';
import { laneOf } from '../../src/review/routing.js';
import { human, ref } from './helpers.js';

const NOW = '2026-12-18T15:30:00.000Z'; // a Friday afternoon

describe('demo seed', () => {
  const t0 = Date.now();
  const s = generateSeed({ now: NOW, ref, human });
  const ms = Date.now() - t0;

  it('is generated quickly and deterministically', () => {
    expect(ms).toBeLessThan(5000);
    expect(JSON.stringify(generateSeed({ now: NOW, ref, human }))).toBe(JSON.stringify(s));
  });

  it('has realistic volume and stays small enough for browser storage', () => {
    expect(s.items.length).toBeGreaterThan(200);
    expect(JSON.stringify(s).length).toBeLessThan(4_500_000);
  });

  it('never records anything after "now", and events are in time order', () => {
    for (const e of s.events) expect(e.at <= NOW, `${e.type} ${e.at}`).toBe(true);
    for (let i = 1; i < s.events.length; i++) expect(s.events[i].at >= s.events[i - 1].at).toBe(true);
  });

  it('fills every lane and status the demo needs', () => {
    const lanes = new Set(s.items.map(laneOf).filter(Boolean));
    for (const l of ['spot_check', 'attention', 'standard', 'fast', 'escalated', 'second_approval']) expect(lanes, l).toContain(l);
    const st = new Set(s.items.map((i) => i.status));
    for (const x of ['draft', 'submitted', 'in_review', 'changes_requested', 'escalated', 'pending_second_approval', 'approved', 'approved_with_conditions', 'rejected', 'retired']) expect(st, x).toContain(x);
    expect(s.items.some((i) => i.versions.length >= 2 && Object.values(i.versions.at(-1)!.review.dispositions).some((d) => d.carriedFrom))).toBe(true);
  });

  it('only approves through the guarded workflow: every approval has a named approver and rules version', () => {
    for (const it of s.items) for (const d of it.decisions) {
      expect(d.by).toBeTruthy();
      expect(d.referenceVersion).toBe(ref.version);
      const v = it.versions.find((x) => x.n === d.version)!;
      expect(d.contentHash).toBe(v.contentHash);
      if (d.outcome !== 'rejected' && d.basis === 'review') {
        const dismissedBlocking = v.precheck.findings.some((f) => f.kind === 'blocking' && v.review.dispositions[f.key]?.status === 'dismissed');
        expect(!!d.secondApproval, it.id).toBe(dismissedBlocking);
        expect(v.precheck.findings.filter((f) => f.kind === 'blocking').every((f) => v.review.dispositions[f.key]?.status === 'dismissed')).toBe(true);
      }
    }
  });
});

describe('demo seed: comments on selected text', () => {
  const s = generateSeed({ now: NOW, ref, human });
  it('includes at least one, and every anchor quotes its version exactly', () => {
    const anchored = s.items.flatMap((it) => it.comments.filter((c) => c.anchor).map((c) => ({ it, a: c.anchor! })));
    expect(anchored.length).toBeGreaterThan(0);
    for (const { it, a } of anchored) expect(it.versions.find((v) => v.n === a.version)!.copy.slice(a.start, a.end)).toBe(a.quote);
  });
});
