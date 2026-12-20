// Loads the reference data from a directory (Node). Building and validation live in build.ts,
// which the review web app shares.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ReferenceData } from '../types.js';
import { buildReference, REQUIRED_FILES, ReferenceError } from './build.js';

export { ReferenceError, buildReference, validateReference, REQUIRED_FILES } from './build.js';
export { rateSheetAt, policyPeriodAt } from './lookup.js';

export function loadReference(dir: string): ReferenceData {
  const present = new Set(readdirSync(dir));
  for (const f of REQUIRED_FILES) if (!present.has(f)) throw new ReferenceError(`Reference file missing: ${join(dir, f)}`);
  return buildReference(dir, REQUIRED_FILES.map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') })));
}
