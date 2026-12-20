import { STAGE_LABEL, type Source } from '../../../src/review/pipeline.js';
import { isLater, SPLIT, stageOfState, type Estimate, type State, type Variant } from '../../../src/review/probability.js';
import { num } from './format';

/** A chance as a percentage; never rounds a chance that isn't certain to 0% or 100%. */
export function prob(x: number): string {
  if (x > 0 && x < 0.005) return 'under 1%';
  if (x < 1 && x >= 0.995) return 'over 99%';
  return `${Math.round(x * 100)}%`;
}

/** An interval's ends as plain numbers, e.g. "93 to 98%". */
export function range(e: Estimate, unit: 'pct' | 'days' | 'n' = 'pct'): string {
  if (unit === 'pct') return `${Math.round(e.lo * 100)} to ${Math.round(e.hi * 100)}%`;
  return `${num(e.lo, unit === 'days' ? 1 : 2)} to ${num(e.hi, unit === 'days' ? 1 : 2)}`;
}

export function stateLabel(st: State, variant: Variant = 'stage'): string {
  const stage = stageOfState(st);
  const base = stage === 'approved' ? 'Approved' : STAGE_LABEL[stage as Source];
  return variant === 'round' && (SPLIT as string[]).includes(stage) ? `${base}, ${isLater(st) ? 'later round' : 'first round'}` : base;
}
