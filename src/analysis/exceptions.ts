// Documented exceptions (legal sign-off, approved policy exceptions, conditional approvals).
// They never clear a flag silently: they change its disposition to "documented exception: verify"
// and the quoted evidence is shown so a person can confirm it.

import type { ExceptionEvidence, HistoricalItem, ReferenceData } from '../types.js';
import { findAll, normalize, toSpan } from '../util/text.js';

export function detectExceptions(item: HistoricalItem, ref: ReferenceData): ExceptionEvidence[] {
  const sources: { source: string; text: string }[] = [];
  if (item.notes) sources.push({ source: 'notes', text: item.notes });
  for (const e of item.emails) if (e.isCompliance || /legal/.test(e.from)) sources.push({ source: e.file, text: e.body });
  const out: ExceptionEvidence[] = [];
  const seen = new Set<string>();
  for (const { source, text } of sources) {
    const nt = normalize(text);
    for (const kind of ['legal_signoff', 'documented_exception', 'conditional'] as const) {
      for (const p of ref.exceptions[kind]) {
        for (const m of findAll(nt.text, p)) {
          const sent = nt.sentences.find(([a, b]) => m.start >= a && m.start < b) ?? [m.start, m.end];
          const quote = toSpan(nt, sent[0], sent[1]).quote.trim();
          const key = `${kind}|${source}|${quote}`;
          if (!seen.has(key)) { seen.add(key); out.push({ kind, source, quote }); }
        }
      }
    }
  }
  if (item.decision === 'approved_with_conditions' && !out.some((e) => e.kind === 'conditional')) {
    out.push({ kind: 'conditional', source: 'status', quote: item.statusRaw });
  }
  return out;
}

export const isClearingException = (e: ExceptionEvidence) => e.kind === 'legal_signoff' || e.kind === 'documented_exception';
