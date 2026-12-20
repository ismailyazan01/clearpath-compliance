// Build step for the review web app: bundles the reference data (rules as data) and computes the
// Excel-era baseline from the imported historical tracker, so the browser needs no file access.
//   npx tsx scripts/bundle-reference.ts

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIRED_FILES, loadReference } from '../src/reference/load.js';
import { importTrackers } from '../src/import/tracker.js';
import { isApproved, isDecided } from '../src/import/normalize.js';
import { businessDaysBetween } from '../src/review/time.js';
import type { Baseline } from '../src/review/model.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REF = join(ROOT, 'reference', 'default');
const OUT = join(ROOT, 'web', 'src', 'generated');

const ref = loadReference(REF); // validates
const files = REQUIRED_FILES.map((name) => ({ name, text: readFileSync(join(REF, name), 'utf8') }));
const human = JSON.parse(readFileSync(join(REF, 'human-checklist.json'), 'utf8'));

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : undefined; };
const imp = await importTrackers([join(ROOT, 'samples', 'demo', 'tracker.xlsx')], { asOf: '2026-12-01' });
const decided = imp.items.filter((i) => isDecided(i.decision) && i.dateIn && i.decisionDate && i.decisionDateSource === 'approved_date');
const rounds = decided.map((i) => i.rounds).filter((r): r is number => typeof r === 'number');
const baseline: Baseline = {
  source: 'Imported Excel tracker (synthetic demo history, 2024-2026)',
  decided: decided.length,
  medianBusinessDaysToDecision: median(decided.map((i) => businessDaysBetween(i.dateIn!, i.decisionDate!))),
  meanRounds: rounds.length ? rounds.reduce((a, b) => a + b, 0) / rounds.length : undefined,
  firstPassApprovalRate: decided.length ? decided.filter((i) => isApproved(i.decision) && i.rounds === 1).length / decided.length : undefined,
};

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'reference.json'), JSON.stringify({ dir: 'reference/default', version: ref.version, files, human, baseline }) + '\n');
console.log(`Bundled reference ${ref.version} (${files.length} files, sha ${ref.sha256.slice(0, 12)}); baseline from ${baseline.decided} decided tracker rows:`, baseline);
