import { describe, expect, it } from 'vitest';
import { analyze } from '../src/extract/claims.js';
import { ref } from './helpers.js';

const A = (copy: string, date = '2025-07-01') => analyze(copy, date, ref);

describe('approval language and negation', () => {
  it('flags plain approval language', () => {
    const a = A("You're pre-approved! Get approved in minutes.");
    expect(a.approvals.filter((x) => !x.negated && !x.exempt)).toHaveLength(2);
  });
  it('treats negated phrases as negated', () => {
    for (const s of ['Approval is not guaranteed.', "We can't guarantee approval.", 'There is no guarantee of approval.']) {
      const a = A(s);
      expect(a.approvals.every((x) => x.negated || x.exempt), s).toBe(true);
      expect(a.banned.every((x) => x.negated || x.exempt), s).toBe(true);
    }
  });
  it('does not let a negation in another clause hide approval language', () => {
    const a = A('No hassle, get approved today.');
    expect(a.approvals.some((x) => !x.negated)).toBe(true);
  });
  it('exempts wording inside an approved disclosure', () => {
    const a = A('Prequalification is not an approval or offer of credit.');
    expect(a.approvals).toHaveLength(1);
    expect(a.approvals[0].exempt).toBe(true);
  });
});

describe('rates', () => {
  it('parses APR ranges and "as low as"', () => {
    const a = A('Rates as low as 8.49% APR. Fixed rates from 8.49% to 35.99% APR.');
    expect(a.aprRanges.map((r) => [r.min, r.max])).toEqual([[8.49, 35.99]]);
    expect(a.asLowAs.map((r) => r.value)).toEqual([8.49]);
  });
  it('does not treat cash back or savings percents as rate claims', () => {
    const a = A('Earn 1.5% cash back on every purchase. Save up to 20% on fees.');
    expect(a.percents.filter((p) => p.isRateClaim)).toHaveLength(0);
  });
  it('recognizes promotional terms', () => {
    const a = A('0% intro APR on balance transfers for 18 months, then 20.49% to 29.99% variable APR.');
    expect(a.promoPeriods.map((p) => p.value)).toEqual([18]);
    expect(a.gotoRates.map((p) => p.value)).toEqual([20.49]);
    expect(a.aprRanges.map((r) => [r.min, r.max])).toEqual([[20.49, 29.99]]);
  });
  it('finds representative examples', () => {
    const a = A('Representative example: a $10,000 loan repaid over 36 months at 15.99% APR has monthly payments of $351.52.');
    expect(a.exampleBlocks).toHaveLength(1);
  });
});

describe('disclosures and judgment features', () => {
  it('matches disclosure versions and records whether they were in effect', () => {
    const v1 = "Checking your rate won't affect your credit score.";
    expect(A(v1, '2025-07-01').disclosures[0].effective).toBe(true);
    expect(A(v1, '2026-02-01').disclosures[0].effective).toBe(false);
  });
  it('extracts judgment features with verbatim evidence', () => {
    const a = A('The LOWEST rates around. Limited time! Take a step toward a debt-free future.');
    const ids = a.features.map((f) => f.featureId).sort();
    expect(ids).toEqual(['J-DEBT-FREE', 'J-SUPERLATIVE', 'J-URGENCY']);
    expect(a.features.find((f) => f.featureId === 'J-SUPERLATIVE')!.evidence[0].quote).toBe('LOWEST');
  });
  it('does not count "debt-free" or "risk-free" as a free claim', () => {
    expect(A('Become debt-free. Risk-free.').features.some((f) => f.featureId === 'J-FREE')).toBe(false);
    expect(A('Free to check your rate.').features.some((f) => f.featureId === 'J-FREE')).toBe(true);
  });
});
