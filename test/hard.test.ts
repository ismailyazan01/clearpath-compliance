import { describe, expect, it } from 'vitest';
import { evaluateItem } from '../src/checks/hard.js';
import { item, ref } from './helpers.js';

const ev = (over: Parameters<typeof item>[0]) => evaluateItem(item(over), ref).hard;
const status = (h: ReturnType<typeof ev>, id: string) => h.results.find((r) => r.criterionId === id)!.status;

describe('personal loan rate claims', () => {
  it('passes a full APR range that matches the rate sheet in effect', () => {
    const h = ev({ copyText: 'Fixed rates from 8.49% to 35.99% APR. Apply online.' });
    expect(h.status).toBe('pass');
    expect(h.passedCriteria).toEqual(expect.arrayContaining(['PL-01', 'PL-03']));
  });

  it('fails a teaser rate without the APR range, quoting the original text', () => {
    const h = ev({ copyText: 'Rates as low as 8.49% APR. Apply online.' });
    expect(h.status).toBe('fail');
    expect(h.failedCriteria).toContain('PL-01');
    const r = h.results.find((x) => x.criterionId === 'PL-01')!;
    expect(r.evidence[0].quote).toBe('Rates as low as 8.49% APR.');
  });

  it('judges rates against the sheet in effect on the decision date', () => {
    const copy = 'Fixed rates from 7.99% to 35.99% APR.';
    expect(status(ev({ copyText: copy, decisionDate: '2025-03-01' }), 'PL-03')).toBe('pass');
    expect(status(ev({ copyText: copy, decisionDate: '2025-07-01' }), 'PL-03')).toBe('fail');
  });

  it('requires a representative example when a trigger term appears, and does not read its APR as a teaser', () => {
    const trigger = 'Fixed rates from 8.49% to 35.99% APR. Pay just $199/month.';
    expect(ev({ copyText: trigger }).failedCriteria).toContain('PL-02');
    const withExample = `${trigger} Representative example: a $10,000 loan repaid over 36 months at 15.99% APR has monthly payments of $351.52.`;
    const h = ev({ copyText: withExample });
    expect(status(h, 'PL-02')).toBe('pass');
    expect(status(h, 'PL-01')).toBe('pass');
  });
});

describe('all-or-nothing', () => {
  it('fails an item with two hard failures however many criteria it satisfies', () => {
    const h = ev({
      offerType: 'prequalification',
      copyText: "You're pre-approved! Rates as low as 8.99% APR. Checking your rate uses a soft credit inquiry, which won't affect your credit score. Prequalification is not an approval or offer of credit.",
      decisionDate: '2026-06-18',
    });
    expect(h.status).toBe('fail');
    expect(h.failedCriteria).toEqual(expect.arrayContaining(['PL-01', 'PQ-01']));
    expect(h.passedCriteria.length).toBeGreaterThan(0);
  });
});

describe('rule changes and segments', () => {
  const prequal = "Check your rate in minutes. Fixed rates from 8.49% to 35.99% APR. Checking your rate won't affect your credit score.";
  it('applies PQ-03 only to decisions made after it took effect', () => {
    expect(status(ev({ offerType: 'prequalification', copyText: prequal, decisionDate: '2024-11-01' }), 'PQ-03')).toBe('not_applicable');
    expect(status(ev({ offerType: 'prequalification', copyText: prequal, decisionDate: '2025-02-01' }), 'PQ-03')).toBe('fail');
  });
  it('applies the affiliate disclosure rule only to affiliate copy', () => {
    const copy = 'Fixed rates from 8.49% to 35.99% APR.';
    expect(status(ev({ copyText: copy }), 'AFF-01')).toBe('not_applicable');
    expect(status(ev({ copyText: copy, channel: 'affiliate', partner: 'LoanLantern' }), 'AFF-01')).toBe('fail');
  });
  it('rejects a retired disclosure version', () => {
    const copy = "Check your rate. Fixed rates from 8.99% to 35.99% APR. Checking your rate won't affect your credit score. Prequalification is not an approval or offer of credit.";
    expect(status(ev({ offerType: 'prequalification', copyText: copy, decisionDate: '2025-07-01' }), 'PQ-02')).toBe('pass');
    expect(status(ev({ offerType: 'prequalification', copyText: copy, decisionDate: '2026-04-01' }), 'PQ-02')).toBe('fail');
  });
  it('checks mortgage NMLS and Equal Housing disclosures', () => {
    const base = { product: 'mortgage' as const, offerType: 'prequalification' as const, channel: 'email' as const };
    const good = 'See how much home you can afford. Prequalification is not an approval or offer of credit. ClearPath Financial NMLS #1234567. Equal Housing Opportunity. Unsubscribe. ClearPath Financial, 100 Example Plaza, Suite 400, Austin, TX 78701';
    const h = ev({ ...base, copyText: good });
    expect(h.failedCriteria).toEqual([]);
    expect(ev({ ...base, copyText: good.replace('1234567', '7654321') }).failedCriteria).toContain('MTG-01');
    expect(ev({ ...base, copyText: good.replace('Equal Housing Opportunity. ', '') }).failedCriteria).toContain('MTG-02');
  });
});

describe('missing information never passes', () => {
  it('marks an item without copy as not assessed', () => {
    const h = ev({ copyText: undefined });
    expect(h.status).toBe('not_assessed');
    expect(h.notAssessedReason).toMatch(/copy/i);
  });
  it('marks an item without a decision date or segment as not assessed', () => {
    expect(ev({ copyText: 'x', decisionDate: undefined }).status).toBe('not_assessed');
    expect(ev({ copyText: 'x', product: undefined }).status).toBe('not_assessed');
  });
});
