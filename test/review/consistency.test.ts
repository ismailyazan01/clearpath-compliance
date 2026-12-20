import { describe, expect, it } from 'vitest';
import { generateSeed } from '../../src/review/demo/seed.js';
import { reviewerConsistency } from '../../src/review/metrics.js';
import { human, ref } from './helpers.js';

// The demo plants one difference: Rosa Diaz accepts judgment-call wording more often than the team.
const DATES = ['2026-12-18T15:30:00.000Z', '2027-01-26T15:00:00.000Z', '2027-03-03T17:00:00.000Z', '2027-05-11T14:00:00.000Z'];

describe('reviewer consistency on the demo history', () => {
  for (const now of DATES) {
    it(`finds the planted difference and nothing else (${now.slice(0, 10)})`, () => {
      const s = generateSeed({ now, ref, human });
      const { rows } = reviewerConsistency(s, ref, now.slice(0, 10));
      const flags = rows.flatMap((r) => (['judgment', 'blocking', 'added'] as const)
        .filter((k) => r[k].verdict === 'higher' || r[k].verdict === 'lower').map((k) => `${r.id}:${k}:${r[k].verdict}`));
      expect(flags).toEqual(['u-rdiaz:judgment:higher']);
      // Others are compared without the flagged reviewer, so one outlier can't make them look like the opposite one.
      for (const r of rows.filter((x) => x.id !== 'u-rdiaz')) expect(r.judgment.without).toEqual(['u-rdiaz']);
    });
  }

  it('counts each decision once: dismissals carried to a later version are not counted again', () => {
    const s = generateSeed({ now: DATES[0], ref, human });
    const { rows } = reviewerConsistency(s, ref, DATES[0].slice(0, 10), 1000);
    const decided = s.items.flatMap((it) => it.versions.flatMap((v) => v.precheck.findings
      .filter((f) => f.kind === 'advisory' && v.review.dispositions[f.key] && !v.review.dispositions[f.key].carriedFrom)));
    const counted = rows.reduce((a, r) => a + r.judgment.n, 0);
    expect(counted).toBeLessThanOrEqual(decided.length);
    expect(counted).toBeGreaterThan(0);
  });
});
