// Converts Excel-era review records into a history file for the review app.
//   npm run history -- --tracker tracker.xlsx [--tracker more.csv] [--emails dir] [--copy dir]
//                      [--links manual-links.csv] --as-of YYYY-MM-DD --out history.json
//                      [--label "Excel tracker 2024-2026"] [--default-year 2026] [--issues data-issues.csv]
// A compliance lead then imports the file in the app (Past decisions -> Import history).
// The file contains past decisions as recorded. It does not re-check them against the rules:
// that is the counsel-directed historical audit's job (npm run audit, docs/AUDIT.md).

import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildHistory } from '../src/import/history.js';
import { toCsv } from '../src/util/csv.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { values } = parseArgs({
  options: {
    tracker: { type: 'string', multiple: true }, emails: { type: 'string' }, copy: { type: 'string' }, links: { type: 'string' },
    'as-of': { type: 'string' }, out: { type: 'string' }, label: { type: 'string' }, 'default-year': { type: 'string' },
    reference: { type: 'string' }, issues: { type: 'string' }, help: { type: 'boolean' },
  },
});
if (values.help || !values.tracker?.length || !values.out || !values['as-of']) {
  console.log('Usage: npm run history -- --tracker <file> [--tracker <file>] [--emails <dir>] [--copy <dir>] [--links <csv>] --as-of YYYY-MM-DD --out <history.json> [--label "..."] [--issues <csv>]');
  process.exit(values.help ? 0 : 1);
}
const { file, issues } = await buildHistory({
  trackers: values.tracker, emailDir: values.emails, copyDir: values.copy, linksFile: values.links,
  referenceDir: values.reference ?? join(ROOT, 'reference', 'default'), asOf: values['as-of'],
  defaultYear: values['default-year'] ? Number(values['default-year']) : undefined,
  label: values.label ?? `Imported tracker (${values.tracker.map((t) => t.split(/[\\/]/).pop()).join(', ')})`,
});
writeFileSync(values.out, JSON.stringify(file) + '\n');
const byCode = new Map<string, number>();
for (const i of issues) byCode.set(i.code, (byCode.get(i.code) ?? 0) + 1);
console.log(`Wrote ${file.counts.records} past decisions to ${values.out} (${file.counts.trackerRows} tracker rows; ${file.counts.skippedOpen} still open, left out; ${file.counts.withCopy} with ad text; ${file.counts.emailsLinked} compliance emails).`);
if (byCode.size) {
  // Data-quality notes only (rows that couldn't be read, emails with no tracker ID): no rule checks.
  console.log(`Data notes: ${[...byCode].map(([c, n]) => `${c} ${n}`).join(', ')}.`);
  const where = (i: (typeof issues)[number]) => [i.source?.file, i.source?.sheet, i.source?.row && `row ${i.source.row}`].filter(Boolean).join(', ');
  // One example of each kind, rarest first: the rare ones are usually the rows to fix by hand.
  for (const [code] of [...byCode].sort((a, b) => a[1] - b[1])) {
    const i = issues.find((x) => x.code === code)!;
    console.log(`  e.g. ${code}${where(i) ? ` (${where(i)})` : ''}: ${i.message}`);
  }
  if (values.issues) {
    writeFileSync(values.issues, toCsv(issues.map((i) => ({ code: i.code, item_id: i.itemId ?? '', file: i.source?.file ?? '', sheet: i.source?.sheet ?? '', row: i.source?.row ?? '', message: i.message })), ['code', 'item_id', 'file', 'sheet', 'row', 'message']));
    console.log(`All ${issues.length} notes written to ${values.issues}.`);
  } else console.log(`Add --issues <file.csv> to list all ${issues.length} with their rows.`);
}
