import { describe, expect, it } from 'vitest';
import { normalize, toSpan } from '../src/util/text.js';
import { parseLooseDate } from '../src/util/dates.js';

describe('normalize', () => {
  it('unifies quotes, dashes and whitespace and maps back to the original', () => {
    const orig = 'Rates  as low as 7.99%\u2014see \u201Cterms\u201D.\nApply   now';
    const nt = normalize(orig);
    expect(nt.text).toBe('rates as low as 7.99%-see "terms". apply now');
    const i = nt.text.indexOf('"terms"');
    expect(toSpan(nt, i, i + 7).quote).toBe('\u201Cterms\u201D');
  });

  it('does not split sentences on decimals or e.g.', () => {
    const nt = normalize('Rates from 7.99% to 35.99% APR. E.g. a loan. Next line\nThird');
    const sents = nt.sentences.map(([a, b]) => nt.text.slice(a, b));
    expect(sents).toEqual(['rates from 7.99% to 35.99% apr.', 'e.g. a loan.', 'next line', 'third']);
  });
});

describe('parseLooseDate', () => {
  it('parses the formats found in trackers', () => {
    expect(parseLooseDate('2025-12-02').iso).toBe('2025-12-02');
    expect(parseLooseDate('12/02/2025').iso).toBe('2025-12-02');
    expect(parseLooseDate('12/2/25').iso).toBe('2025-12-02');
    expect(parseLooseDate('Dec 2, 2025').iso).toBe('2025-12-02');
    expect(parseLooseDate('45993').iso).toBe('2025-12-02');
  });
  it('marks a missing year as inferred, and never guesses without a fallback', () => {
    expect(parseLooseDate('12/02', 2026)).toEqual({ iso: '2026-12-02', yearInferred: true });
    expect(parseLooseDate('12/02').iso).toBeUndefined();
    expect(parseLooseDate('13/45/2025').iso).toBeUndefined();
  });
});
