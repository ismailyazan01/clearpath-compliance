import { describe, expect, it } from 'vitest';
import { categorizeDeterministic } from '../src/categorize/feedback.js';
import { categorizeWithLlm, newLlmStats, verifyQuote, type Classifier } from '../src/categorize/llm.js';
import { applyVerification, buildVerificationSample } from '../src/categorize/verify.js';
import { detectExceptions, isClearingException } from '../src/analysis/exceptions.js';
import type { ItemFinding } from '../src/types.js';
import { item, ref } from './helpers.js';

describe('deterministic categorization', () => {
  it('labels feedback with a fixed reason and a verbatim quote', () => {
    const it0 = item({ notes: 'Rejected. Needs the full APR range. Also too much urgency.' });
    const labels = categorizeDeterministic(it0, ref);
    expect(labels.map((l) => l.reasonId).sort()).toEqual(['R-APR-RANGE', 'R-J-URGENCY']);
    const apr = labels.find((l) => l.reasonId === 'R-APR-RANGE')!;
    expect(apr.segment).toBe('Needs the full APR range.');
    expect(it0.notes).toContain(apr.quote);
  });
  it('ignores reasons that cannot apply to the segment', () => {
    // NMLS only applies to mortgage; a personal-loan note mentioning it is not counted as that reason.
    const labels = categorizeDeterministic(item({ notes: 'Missing NMLS ID.' }), ref);
    expect(labels.map((l) => l.reasonId)).not.toContain('R-NMLS');
  });
});

describe('optional local LLM: adds only, every quote checked by code', () => {
  it('keeps valid proposals and discards unknown reasons, invented quotes and duplicates', async () => {
    const it0 = item({ notes: 'Needs the full APR range. Tone is a bit pushy.' });
    const existing = categorizeDeterministic(it0, ref);
    const mock: Classifier = async (segments) => segments.map((s) =>
      s.text.startsWith('Needs')
        ? [{ reason_id: 'R-APR-RANGE', quote: 'full APR range' }]          // duplicate of a deterministic label
        : [
            { reason_id: 'R-J-URGENCY', quote: 'a bit pushy' },            // valid: new label
            { reason_id: 'R-MADE-UP', quote: 'pushy' },                    // not in taxonomy
            { reason_id: 'R-J-SUPERLATIVE', quote: 'says best rates' },    // quote not in source
          ]);
    const stats = newLlmStats();
    const added = await categorizeWithLlm(it0, ref, existing, mock, stats);
    expect(added).toEqual([{ reasonId: 'R-J-URGENCY', method: 'llm', source: 'notes', quote: 'a bit pushy', segment: 'Tone is a bit pushy.' }]);
    expect(stats).toMatchObject({ malformedResponses: 0, proposed: 4, accepted: 1, discardedDuplicate: 1, discardedUnknownReason: 1, discardedQuoteNotFound: 1 });
  });
  it('returns the original text for a quote found after normalization', () => {
    expect(verifyQuote('Don\u2019t say \u201Cguaranteed\u201D.', "don't say \"guaranteed\"")).toBe('Don\u2019t say \u201Cguaranteed\u201D');
    expect(verifyQuote('Short.', 'ok')).toBeUndefined();
  });
});

describe('human verification', () => {
  it('exports a deterministic stratified sample and applies Y/N verdicts', () => {
    const f = (id: string, notes: string): ItemFinding => ({
      item: { ...item({ id, notes }), emailFiles: [] } as ItemFinding['item'],
      hard: { status: 'pass', results: [], failedCriteria: [], passedCriteria: [] },
      features: [], reasons: categorizeDeterministic(item({ id, notes }), ref), exceptions: [],
      judgment: { eligible: false, flagged: false, insufficientData: false }, labelStatus: 'clean',
    });
    const findings = [f('A', 'Needs the full APR range.'), f('B', 'Add the full APR range please.'), f('C', 'Limited time is too much pressure.')];
    const titles = new Map(ref.reasons.map((r) => [r.id, r.title]));
    const sample = buildVerificationSample(findings, titles, 10);
    expect(buildVerificationSample(findings, titles, 10)).toEqual(sample);
    expect(sample.map((r) => r.reason_id).sort()).toEqual(['R-APR-RANGE', 'R-APR-RANGE', 'R-J-URGENCY']);
    const filled = sample.map((r) => ({ ...r, is_correct: r.item_id === 'B' ? 'N' : 'Y' }));
    const v = applyVerification(findings, filled);
    expect(v).toMatchObject({ provided: true, judged: 3, correct: 2, unmatched: 0 });
    expect(findings[1].reasons[0].verification).toBe('incorrect');
    expect(v.ci![0]).toBeLessThan(v.precision!);
  });
});

describe('documented exceptions', () => {
  it('finds legal sign-off and conditional approvals with quotes', () => {
    const ex = detectExceptions(item({ notes: 'Approved per legal (J. Park), see ticket.', decision: 'approved_with_conditions', statusRaw: 'Approved w/ conditions' }), ref);
    expect(ex.map((e) => e.kind).sort()).toEqual(['conditional', 'legal_signoff']);
    expect(ex.find((e) => e.kind === 'legal_signoff')!.quote).toBe('Approved per legal (J. Park), see ticket.');
    expect(ex.filter(isClearingException).map((e) => e.kind)).toEqual(['legal_signoff']);
  });
});

describe('optional local LLM: unreadable answers', () => {
  it('counts an unreadable answer and adds nothing', async () => {
    const stats = newLlmStats();
    const added = await categorizeWithLlm(item({ notes: 'Tone is pushy.' }), ref, [], async () => null, stats);
    expect(added).toEqual([]);
    expect(stats.malformedResponses).toBe(1);
  });
});
