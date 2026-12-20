// Reference data as the review product sees it: the base rules plus rate-sheet changes that
// compliance published in the tool. Every pre-check and approval records the resulting version.

import type { ReferenceData } from '../types.js';
import { sha256Text } from '../util/sha256.js';
import type { RateSheetChange, Template } from './model.js';

export function withRateChanges(base: ReferenceData, changes: Pick<RateSheetChange, 'id' | 'product' | 'effectiveFrom' | 'aprMin' | 'aprMax' | 'introApr' | 'introMonths' | 'annualFee'>[]): ReferenceData {
  if (changes.length === 0) return base;
  const sheets = base.rateSheets.map((r) => ({ ...r }));
  for (const c of [...changes].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))) {
    const open = sheets.filter((r) => r.product === c.product && r.effectiveFrom < c.effectiveFrom && (r.effectiveTo === undefined || r.effectiveTo > c.effectiveFrom));
    for (const r of open) r.effectiveTo = c.effectiveFrom;
    const prev = open[0];
    sheets.push({
      product: c.product, effectiveFrom: c.effectiveFrom, aprMin: c.aprMin, aprMax: c.aprMax,
      introApr: c.introApr ?? prev?.introApr, introMonths: c.introMonths ?? prev?.introMonths,
      annualFee: c.annualFee ?? prev?.annualFee,
    });
  }
  const ids = changes.map((c) => c.id).join('+');
  return {
    ...base,
    rateSheets: sheets,
    version: `${base.version}+${ids}`,
    sha256: sha256Text(`${base.sha256}\n${JSON.stringify(sheets)}`),
  };
}

const FIELD_RX = /\{\{(\w+)\}\}/g;

/** Field values may not carry claims: no rates, amounts, or line breaks. */
export function templateFieldProblems(t: Template, fields: Record<string, string>): string[] {
  const out: string[] = [];
  for (const f of t.fields) {
    const v = (fields[f.key] ?? '').trim();
    if (!v) { out.push(`${f.label} is required.`); continue; }
    if (v.length > 100) out.push(`${f.label} is too long.`);
    if (/[%$\n]/.test(v)) out.push(`${f.label} cannot contain rates, amounts or line breaks.`);
    if (f.key.endsWith('url') && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(v)) out.push(`${f.label} must be a full https:// URL.`);
  }
  return out;
}

export function renderTemplate(t: Template, fields: Record<string, string>): string {
  return t.body.replace(FIELD_RX, (_, k: string) => (fields[k] ?? '').trim());
}
