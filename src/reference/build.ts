// Builds and validates the reference data ("rules as data") from file contents. Pure: no file
// system access, so the review web app runs exactly the same rules as the audit.
// Any invalid pattern, date or unknown check fails loudly.

import { sha256Text } from '../util/sha256.js';
import { isIsoDate } from '../util/dates.js';
import { CHANNELS, OFFER_TYPES, PRODUCTS } from '../types.js';
import type { CriterionDef, ReferenceData, ReasonDef } from '../types.js';
import { CHECKS } from '../checks/hard.js';

export const REQUIRED_FILES = [
  'meta.json', 'company.json', 'rate-sheets.json', 'disclosures.json', 'criteria.json',
  'judgment-features.json', 'reasons.json', 'policy-periods.json', 'phrases.json', 'exceptions.json',
];

export class ReferenceError extends Error {}

export interface ReferenceFile { name: string; text: string }

export function buildReference(dir: string, input: ReferenceFile[]): ReferenceData {
  const byName = new Map(input.map((f) => [f.name, f.text]));
  for (const f of REQUIRED_FILES) if (!byName.has(f)) throw new ReferenceError(`Reference file missing: ${dir}/${f}`);
  const files = REQUIRED_FILES.map((name) => {
    const text = byName.get(name)!;
    return { name, text, sha256: sha256Text(text) };
  });
  const json = (name: string) => {
    const f = files.find((x) => x.name === name)!;
    try { return JSON.parse(f.text); } catch (e) { throw new ReferenceError(`${name}: invalid JSON (${(e as Error).message})`); }
  };
  const ref: ReferenceData = {
    dir,
    version: json('meta.json').version,
    sha256: sha256Text(files.map((f) => `${f.name}:${f.sha256}`).join('\n')),
    files: files.map(({ name, sha256 }) => ({ name, sha256 })),
    company: json('company.json'),
    rateSheets: json('rate-sheets.json'),
    disclosures: json('disclosures.json'),
    criteria: json('criteria.json'),
    judgmentFeatures: json('judgment-features.json'),
    reasons: json('reasons.json'),
    policyPeriods: json('policy-periods.json'),
    phrases: json('phrases.json'),
    exceptions: json('exceptions.json'),
  };
  validateReference(ref);
  return ref;
}

function compile(where: string, pattern: string) {
  try { new RegExp(pattern, 'g'); } catch (e) { throw new ReferenceError(`${where}: invalid pattern ${JSON.stringify(pattern)} (${(e as Error).message})`); }
}

function checkDates(where: string, from: string, to?: string) {
  if (!isIsoDate(from)) throw new ReferenceError(`${where}: effectiveFrom/from must be YYYY-MM-DD, got ${from}`);
  if (to !== undefined && (!isIsoDate(to) || to <= from)) throw new ReferenceError(`${where}: invalid effectiveTo/to ${to}`);
}

export function validateReference(ref: ReferenceData) {
  if (!ref.version) throw new ReferenceError('meta.json: version is required');
  if (!/^\d+$/.test(ref.company.nmlsId)) throw new ReferenceError('company.json: nmlsId must be digits');

  const ids = new Set<string>();
  for (const c of ref.criteria as CriterionDef[]) {
    if (ids.has(c.id)) throw new ReferenceError(`criteria.json: duplicate id ${c.id}`);
    ids.add(c.id);
    if (!CHECKS[c.check]) throw new ReferenceError(`criteria.json: ${c.id} uses unknown check "${c.check}"`);
    checkDates(`criteria.json ${c.id}`, c.effectiveFrom, c.effectiveTo);
    for (const p of c.appliesTo.products ?? []) if (!PRODUCTS.includes(p)) throw new ReferenceError(`${c.id}: unknown product ${p}`);
    for (const o of c.appliesTo.offerTypes ?? []) if (!OFFER_TYPES.includes(o)) throw new ReferenceError(`${c.id}: unknown offer type ${o}`);
    for (const ch of c.appliesTo.channels ?? []) if (!CHANNELS.includes(ch)) throw new ReferenceError(`${c.id}: unknown channel ${ch}`);
    if (c.check === 'required_disclosure') {
      const cat = c.params?.category;
      if (typeof cat !== 'string' || !ref.disclosures.some((d) => d.category === cat)) {
        throw new ReferenceError(`${c.id}: required_disclosure needs params.category present in disclosures.json`);
      }
    }
  }
  for (const r of ref.rateSheets) {
    if (!PRODUCTS.includes(r.product)) throw new ReferenceError(`rate-sheets.json: unknown product ${r.product}`);
    checkDates(`rate-sheets.json ${r.product}`, r.effectiveFrom, r.effectiveTo);
  }
  for (const p of PRODUCTS) {
    const sheets = ref.rateSheets.filter((r) => r.product === p).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    for (let i = 1; i < sheets.length; i++) {
      const prevTo = sheets[i - 1].effectiveTo;
      if (prevTo === undefined || prevTo > sheets[i].effectiveFrom) {
        throw new ReferenceError(`rate-sheets.json: overlapping rate sheets for ${p} at ${sheets[i].effectiveFrom}`);
      }
    }
  }
  for (const d of ref.disclosures) {
    checkDates(`disclosures.json ${d.id} v${d.version}`, d.effectiveFrom, d.effectiveTo);
    if (!d.text.trim()) throw new ReferenceError(`disclosures.json: ${d.id} has empty text`);
  }
  const periods = [...ref.policyPeriods].sort((a, b) => a.from.localeCompare(b.from));
  for (let i = 0; i < periods.length; i++) {
    checkDates(`policy-periods.json ${periods[i].id}`, periods[i].from, periods[i].to);
    if (i > 0 && periods[i - 1].to !== periods[i].from) {
      throw new ReferenceError(`policy-periods.json: periods must be contiguous (${periods[i - 1].id} -> ${periods[i].id})`);
    }
  }
  const fids = new Set<string>();
  for (const f of ref.judgmentFeatures) {
    if (fids.has(f.id)) throw new ReferenceError(`judgment-features.json: duplicate id ${f.id}`);
    fids.add(f.id);
    compile(`judgment-features.json ${f.id}`, f.pattern);
  }
  const rids = new Set<string>();
  for (const r of ref.reasons as ReasonDef[]) {
    if (rids.has(r.id)) throw new ReferenceError(`reasons.json: duplicate id ${r.id}`);
    rids.add(r.id);
    for (const c of r.criteria ?? []) if (!ids.has(c)) throw new ReferenceError(`reasons.json: ${r.id} references unknown criterion ${c}`);
    for (const f of r.features ?? []) if (!fids.has(f)) throw new ReferenceError(`reasons.json: ${r.id} references unknown feature ${f}`);
    r.patterns.forEach((p, i) => compile(`reasons.json ${r.id}[${i}]`, p));
  }
  const ph = ref.phrases;
  for (const [k, v] of Object.entries(ph)) {
    if (typeof v === 'string' && /Pattern$/.test(k)) compile(`phrases.json ${k}`, v);
  }
  compile('phrases.json annualFeePatterns.none', ph.annualFeePatterns.none);
  compile('phrases.json annualFeePatterns.amount', ph.annualFeePatterns.amount);
  ph.banned.forEach((b) => compile(`phrases.json banned ${b.id}`, b.pattern));
  for (const [k, list] of Object.entries(ref.exceptions)) (list as string[]).forEach((p, i) => compile(`exceptions.json ${k}[${i}]`, p));
}

