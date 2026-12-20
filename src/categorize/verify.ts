// Human verification of the reason categorization: export a stratified sample, a person marks each
// label correct/incorrect, and the audit reports measured precision (with a confidence interval)
// instead of assuming the categorization is right.

import type { ItemFinding, ReasonLabel } from '../types.js';
import { stableKey } from '../util/hash.js';
import { wilson } from '../util/stats.js';

export const labelKey = (itemId: string, l: Pick<ReasonLabel, 'reasonId' | 'source' | 'segment'>) =>
  stableKey(`${itemId}|${l.reasonId}|${l.source}|${l.segment}`);

export const SAMPLE_COLUMNS = ['sample_key', 'item_id', 'reason_id', 'reason_title', 'method', 'source', 'quote', 'segment', 'is_correct', 'verifier', 'comment'];

export function buildVerificationSample(findings: ItemFinding[], titles: Map<string, string>, perReason: number) {
  const byReason = new Map<string, { key: string; row: Record<string, string> }[]>();
  for (const f of findings) {
    for (const l of f.reasons) {
      const key = labelKey(f.item.id, l);
      const row = {
        sample_key: key, item_id: f.item.id, reason_id: l.reasonId, reason_title: titles.get(l.reasonId) ?? '',
        method: l.method, source: l.source, quote: l.quote, segment: l.segment, is_correct: '', verifier: '', comment: '',
      };
      byReason.set(l.reasonId, [...(byReason.get(l.reasonId) ?? []), { key, row }]);
    }
  }
  const rows: Record<string, string>[] = [];
  for (const id of [...byReason.keys()].sort()) {
    const list = byReason.get(id)!.sort((a, b) => a.key.localeCompare(b.key)).slice(0, perReason);
    rows.push(...list.map((x) => x.row));
  }
  return rows;
}

export interface VerificationSummary {
  provided: boolean;
  judged: number;
  correct: number;
  precision?: number;
  ci?: [number, number];
  unmatched: number;
  byReason: { reasonId: string; judged: number; correct: number; precision: number; ci: [number, number] }[];
}

const yes = (s: string) => /^(?:y|yes|true|1|correct)$/i.test(s.trim());
const no = (s: string) => /^(?:n|no|false|0|incorrect|wrong)$/i.test(s.trim());

/** Marks sampled labels; labels judged incorrect are excluded from reason counts. */
export function applyVerification(findings: ItemFinding[], rows: Record<string, string>[] | undefined): VerificationSummary {
  if (!rows) return { provided: false, judged: 0, correct: 0, unmatched: 0, byReason: [] };
  const verdicts = new Map<string, 'correct' | 'incorrect'>();
  for (const r of rows) {
    const v = r.is_correct ?? '';
    if (yes(v)) verdicts.set(r.sample_key, 'correct');
    else if (no(v)) verdicts.set(r.sample_key, 'incorrect');
  }
  const per = new Map<string, { judged: number; correct: number }>();
  let matched = 0;
  for (const f of findings) {
    for (const l of f.reasons) {
      const v = verdicts.get(labelKey(f.item.id, l));
      if (!v) continue;
      matched++;
      l.verification = v;
      const p = per.get(l.reasonId) ?? { judged: 0, correct: 0 };
      p.judged++;
      if (v === 'correct') p.correct++;
      per.set(l.reasonId, p);
    }
  }
  const judged = [...per.values()].reduce((a, b) => a + b.judged, 0);
  const correct = [...per.values()].reduce((a, b) => a + b.correct, 0);
  return {
    provided: true, judged, correct,
    precision: judged ? correct / judged : undefined,
    ci: judged ? wilson(correct, judged) : undefined,
    unmatched: verdicts.size - matched,
    byReason: [...per.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([reasonId, p]) => ({
      reasonId, judged: p.judged, correct: p.correct, precision: p.correct / p.judged, ci: wilson(p.correct, p.judged),
    })),
  };
}
