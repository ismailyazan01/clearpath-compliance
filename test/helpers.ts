import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadReference } from '../src/reference/load.js';
import type { HistoricalItem } from '../src/types.js';

export const REF_DIR = resolve(__dirname, '..', 'reference', 'default');
export const ref = loadReference(REF_DIR);

export function tmp(prefix = 'cp-audit-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function item(over: Partial<HistoricalItem> = {}): HistoricalItem {
  return {
    id: 'T-1', idGenerated: false, source: { file: 'test.xlsx', row: 2 }, raw: {},
    decisionDate: '2025-07-01', product: 'personal_loan', offerType: 'product', offerTypeInferred: false,
    channel: 'paid_social', statusRaw: 'Approved', decision: 'approved', live: 'unknown', emails: [],
    ...over,
  };
}
