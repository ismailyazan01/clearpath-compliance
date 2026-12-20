// Build step for the review web app:
//   - bundles the reference data (rules as data), so the browser needs no file access;
//   - builds the demo's history file (web/public/demo-history.json) from the synthetic Excel
//     tracker with the same converter a real import uses (npm run history), and the Excel-era
//     baseline from it with the same function the app uses after an import;
//   - copies pdf.js (web/public/vendor/pdfjs/), which the app loads only when a PDF is attached,
//     and writes the sample creative files (web/public/samples/).
//   npx tsx scripts/bundle-reference.ts

import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIRED_FILES, loadReference } from '../src/reference/load.js';
import { buildHistory } from '../src/import/history.js';
import { historyBaseline } from '../src/review/history.js';
import { LANDING_NAME, MAILER_NAME, holidayMailer } from './lib/sample-creative.js';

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

// pdf.js: the browser build and its worker, with its license (Apache-2.0).
const pdfjsDir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const pdfjsVersion = JSON.parse(readFileSync(join(pdfjsDir, 'package.json'), 'utf8')).version;
const VENDOR = join(PUBLIC, 'vendor', 'pdfjs');
mkdirSync(VENDOR, { recursive: true });
// Served as .js: every static host sends that as JavaScript, which a module import needs.
for (const [from, to] of [['build/pdf.min.mjs', 'pdf.min.js'], ['build/pdf.worker.min.mjs', 'pdf.worker.min.js'], ['LICENSE', 'LICENSE']]) copyFileSync(join(pdfjsDir, from), join(VENDOR, to));
const SAMPLES = join(PUBLIC, 'samples');
mkdirSync(SAMPLES, { recursive: true });
writeFileSync(join(SAMPLES, MAILER_NAME), await holidayMailer());
copyFileSync(join(ROOT, 'samples', 'creative', LANDING_NAME), join(SAMPLES, LANDING_NAME));
console.log(`Bundled reference ${ref.version} (${files.length} files, sha ${ref.sha256.slice(0, 12)}); demo history ${history.counts.records} decisions; pdf.js ${pdfjsVersion}; sample creative; baseline from ${baseline.decided} decided rows:`, baseline);
