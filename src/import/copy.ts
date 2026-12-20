// Copy text of the decided version, from `<copyDir>/<item id>.txt` files and/or a tracker column.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataIssue, HistoricalItem } from '../types.js';
import { normalize } from '../util/text.js';

const safeName = (id: string) => id.replace(/[\\/:*?"<>|]/g, '_');

export function attachCopy(items: HistoricalItem[], copyDir: string | undefined): DataIssue[] {
  const issues: DataIssue[] = [];
  const files = new Map<string, string>();
  if (copyDir) {
    if (!existsSync(copyDir)) throw new Error(`Copy directory not found: ${copyDir}`);
    for (const f of readdirSync(copyDir)) if (f.toLowerCase().endsWith('.txt')) files.set(f.slice(0, -4), join(copyDir, f));
  }
  const used = new Set<string>();
  for (const it of items) {
    const path = files.get(safeName(it.id));
    if (path) {
      used.add(safeName(it.id));
      const text = readFileSync(path, 'utf8');
      if (it.copyText && normalize(it.copyText).text !== normalize(text).text) {
        issues.push({ itemId: it.id, code: 'copy_conflict', source: it.source, message: 'Copy file and tracker copy column differ; using the copy file.' });
      }
      it.copyText = text;
      it.copySource = 'file';
    }
    const decided = it.decision === 'approved' || it.decision === 'approved_with_conditions' || it.decision === 'rejected';
    if (decided && !it.copyText) {
      issues.push({ itemId: it.id, code: 'copy_missing', source: it.source, message: 'No copy text for the decided version; hard checks cannot run.' });
    }
  }
  for (const k of files.keys()) {
    if (!used.has(k)) issues.push({ code: 'copy_orphan', source: { file: `${k}.txt` }, message: `Copy file ${k}.txt matches no tracker item.` });
  }
  return issues;
}
