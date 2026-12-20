import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HumanCheckDef } from '../../src/review/precheck.js';
import { REF_DIR, ref } from '../helpers.js';

export { ref };
export const human: HumanCheckDef[] = JSON.parse(readFileSync(join(REF_DIR, 'human-checklist.json'), 'utf8'));
