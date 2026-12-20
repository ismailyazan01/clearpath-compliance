// Reference data bundled at build time (scripts/bundle-reference.ts): the same rules the audit uses.
import bundle from './generated/reference.json';
import { buildReference } from '../../src/reference/build.js';
import type { HumanCheckDef } from '../../src/review/precheck.js';
import type { Baseline } from '../../src/review/model.js';

export const BASE_REF = buildReference(bundle.dir, bundle.files);
export const HUMAN_CHECKS = bundle.human as HumanCheckDef[];
export const BASELINE = bundle.baseline as Baseline;
