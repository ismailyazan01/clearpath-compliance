import { describe, expect, it } from 'vitest';
import { composeCopy, possibleDefects, type FeatureId } from '../../src/review/demo/copy.js';
import { precheck } from '../../src/review/precheck.js';
import { CHANNELS, type Channel, type OfferType, type Product } from '../../src/types.js';
import { ref } from './helpers.js';

const DATE = '2026-12-01';
const segments: [Product, OfferType][] = [['personal_loan', 'product'], ['personal_loan', 'prequalification'], ['credit_card', 'product'], ['credit_card', 'prequalification'], ['mortgage', 'prequalification']];
const channels: Channel[] = CHANNELS.filter((c) => c !== 'tv_radio');

const run = (product: Product, offerType: OfferType, channel: Channel, extra: Partial<Parameters<typeof composeCopy>[0]> = {}) => {
  const copy = composeCopy({ product, offerType, channel, partnerName: 'RateScout Media', defects: [], features: [], hidden: [], variant: 1, ...extra }, ref, DATE);
  return precheck({ title: 't', product, offerType, channel, partnerId: 'p', platform: 'Meta', landingPageUrl: 'https://x.example/a', targetLaunch: DATE, copy }, ref, DATE);
};

describe('demo copy composer', () => {
  it('produces copy with no findings for every segment and channel', () => {
    for (const [p, o] of segments) for (const ch of channels) {
      const r = run(p, o, ch);
      expect(r.findings.map((f) => `${f.kind}:${f.criterionId ?? f.featureId}: ${f.message}`), `${p}/${o}/${ch}`).toEqual([]);
    }
  });

  it('plants exactly the requested defect', () => {
    for (const [p, o] of segments) for (const ch of channels) {
      for (const d of possibleDefects(p, o, ch)) {
        const r = run(p, o, ch, { defects: [d] });
        const ids = r.findings.filter((f) => f.kind === 'blocking').map((f) => f.criterionId);
        expect(ids, `${p}/${o}/${ch} ${d}`).toEqual([d]);
      }
    }
  });

  it('plants exactly the requested judgment features', () => {
    const all: FeatureId[] = ['J-SPEED', 'J-INSTANT', 'J-URGENCY', 'J-SUPERLATIVE', 'J-SAVINGS', 'J-TESTIMONIAL', 'J-FREE', 'J-DEBT-FREE'];
    for (const f of all) {
      const r = run('personal_loan', 'prequalification', 'paid_social', { features: [f] });
      expect(r.findings.map((x) => `${x.kind}:${x.featureId ?? x.criterionId}`)).toEqual([`advisory:${f}`]);
    }
  });

  it('the company-age line is a known PL-02 false positive; the rephrased guarantee is invisible to the rules', () => {
    expect(run('personal_loan', 'product', 'web', { hidden: ['company_age'] }).findings.map((f) => f.criterionId)).toEqual(['PL-02']);
    expect(run('personal_loan', 'product', 'web', { hidden: ['rephrased_guarantee'] }).findings).toEqual([]);
  });
});
