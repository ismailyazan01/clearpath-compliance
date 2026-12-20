// Build step for the review web app:
//   - bundles the reference data (rules as data), so the browser needs no file access;
//   - builds the demo's history file (web/public/demo-history.json) from the synthetic Excel
//     tracker with the same converter a real import uses (npm run history), and the Excel-era
//     baseline from it with the same function the app uses after an import.
//   npx tsx scripts/bundle-reference.ts

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIRED_FILES, loadReference } from '../src/reference/load.js';
import { buildHistory } from '../src/import/history.js';
import { historyBaseline } from '../src/review/history.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REF = join(ROOT, 'reference', 'default');
const OUT = join(ROOT, 'web', 'src', 'generated');
const PUBLIC = join(ROOT, 'web', 'public');
const DEMO = join(ROOT, 'samples', 'demo');

const ref = loadReference(REF); // validates
const files = REQUIRED_FILES.map((name) => ({ name, text: readFileSync(join(REF, name), 'utf8') }));
const human = JSON.parse(readFileSync(join(REF, 'human-checklist.json'), 'utf8'));

const { file: history } = await buildHistory({
  trackers: [join(DEMO, 'tracker.xlsx')], emailDir: join(DEMO, 'emails'), copyDir: join(DEMO, 'copy'), linksFile: join(DEMO, 'manual-links.csv'),
  referenceDir: REF, asOf: '2026-12-01', label: 'Demo history: the synthetic Excel tracker, 2024-2026', synthetic: true,
  generatedAt: '2026-12-01T00:00:00.000Z',
});
// Paths relative to the repository, so the file is the same on every machine.
history.sources = history.sources.map((s) => ({ ...s, path: s.path.replace(`${ROOT}/`, '') }));
const baseline = historyBaseline(history.records, 'Imported Excel tracker (synthetic demo history, 2024-2026)');

mkdirSync(OUT, { recursive: true });
mkdirSync(PUBLIC, { recursive: true });
writeFileSync(join(OUT, 'reference.json'), JSON.stringify({ dir: 'reference/default', version: ref.version, files, human, baseline }) + '\n');
writeFileSync(join(PUBLIC, 'demo-history.json'), JSON.stringify(history) + '\n');
console.log(`Bundled reference ${ref.version} (${files.length} files, sha ${ref.sha256.slice(0, 12)}); demo history ${history.counts.records} decisions; baseline from ${baseline.decided} decided rows:`, baseline);
