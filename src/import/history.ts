// Builds a history file for the review app from the Excel-era records, with the same importer
// the historical audit uses (trackers, review emails, copy files, manual email links). Node only.
// The file holds past decisions as recorded: no rule checks, flags or audit findings.

import { readFileSync } from 'node:fs';
import { importTrackers } from './tracker.js';
import { attachCopy } from './copy.js';
import { linkEmails, parseEmailDir } from './email.js';
import { loadReference } from '../reference/load.js';
import { digestPath } from '../pipeline.js';
import { HISTORY_KIND, HISTORY_VERSION, toHistoryRecords, type HistoryFile } from '../review/history.js';
import type { DataIssue } from '../types.js';

export interface HistoryInputs {
  trackers: string[];
  emailDir?: string;
  copyDir?: string;
  linksFile?: string;
  referenceDir: string;
  asOf: string;
  defaultYear?: number;
  label: string;
  synthetic?: boolean;
  /** Fixed timestamp for reproducible files (the demo build); defaults to now. */
  generatedAt?: string;
}

export async function buildHistory(o: HistoryInputs): Promise<{ file: HistoryFile; issues: DataIssue[] }> {
  if (!o.trackers.length) throw new Error('At least one --tracker file is required.');
  const ref = loadReference(o.referenceDir);
  const imp = await importTrackers(o.trackers, { asOf: o.asOf, defaultYear: o.defaultYear });
  const issues: DataIssue[] = [...imp.issues, ...attachCopy(imp.items, o.copyDir)];
  if (o.emailDir) {
    const parsed = await parseEmailDir(o.emailDir);
    issues.push(...parsed.issues);
    issues.push(...linkEmails(parsed.emails, imp.items, ref.company, o.linksFile ? readFileSync(o.linksFile, 'utf8') : undefined).issues);
  }
  const { records, skippedOpen } = toHistoryRecords(imp.items, ref);
  const sources = [...o.trackers, o.emailDir, o.copyDir, o.linksFile].filter((p): p is string => !!p).map(digestPath);
  const file: HistoryFile = {
    kind: HISTORY_KIND, version: HISTORY_VERSION, generatedAt: o.generatedAt ?? new Date().toISOString(), asOf: o.asOf,
    label: o.label, synthetic: !!o.synthetic, sources,
    counts: {
      trackerRows: imp.items.length, records: records.length, skippedOpen,
      emailsLinked: records.reduce((a, r) => a + r.feedback.length, 0), withCopy: records.filter((r) => r.copy).length,
    },
    records,
  };
  return { file, issues };
}
