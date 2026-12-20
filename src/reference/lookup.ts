import type { ReferenceData } from '../types.js';

/** Rate sheet in effect for a product on a date. */
export function rateSheetAt(ref: ReferenceData, product: string, date: string) {
  return ref.rateSheets.find((r) => r.product === product && date >= r.effectiveFrom && (r.effectiveTo === undefined || date < r.effectiveTo));
}

export function policyPeriodAt(ref: ReferenceData, date: string) {
  return ref.policyPeriods.find((p) => date >= p.from && (p.to === undefined || date < p.to));
}
