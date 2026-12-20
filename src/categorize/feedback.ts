// Sorts reviewer feedback (tracker notes + compliance emails) into the fixed reason taxonomy.
// Deterministic: each label comes from a reference pattern and quotes the exact source text.

import type { CriterionDef, HistoricalItem, ReasonDef, ReasonLabel, ReferenceData } from '../types.js';
import { findAll, normalize, toSpan } from '../util/text.js';

export interface FeedbackSegment { source: string; text: string }

/** Sentences/lines of compliance-authored feedback for an item. */
export function feedbackSegments(item: HistoricalItem): FeedbackSegment[] {
  const out: FeedbackSegment[] = [];
  const push = (source: string, body: string) => {
    const nt = normalize(body);
    for (const [s, e] of nt.sentences) {
      const seg = toSpan(nt, s, e).quote.trim();
      if (seg) out.push({ source, text: seg });
    }
  };
  if (item.notes) push('notes', item.notes);
  for (const e of item.emails) if (e.isCompliance) push(e.file, e.body);
  return out;
}

function reasonApplies(r: ReasonDef, item: HistoricalItem, criteria: Map<string, CriterionDef>): boolean {
  if (!r.criteria?.length) return true;
  if (!item.product || !item.offerType || !item.channel) return true;
  return r.criteria.some((id) => {
    const ap = criteria.get(id)!.appliesTo;
    return (!ap.products || ap.products.includes(item.product!))
      && (!ap.offerTypes || ap.offerTypes.includes(item.offerType!))
      && (!ap.channels || ap.channels.includes(item.channel!));
  });
}

export function categorizeDeterministic(item: HistoricalItem, ref: ReferenceData, segments = feedbackSegments(item)): ReasonLabel[] {
  const criteria = new Map(ref.criteria.map((c) => [c.id, c]));
  const labels: ReasonLabel[] = [];
  const seen = new Set<string>();
  for (const seg of segments) {
    const nt = normalize(seg.text);
    for (const r of ref.reasons) {
      if (!reasonApplies(r, item, criteria)) continue;
      for (const p of r.patterns) {
        const m = findAll(nt.text, p)[0];
        if (!m) continue;
        const key = `${r.id}|${seg.source}|${seg.text}`;
        if (seen.has(key)) break;
        seen.add(key);
        labels.push({ reasonId: r.id, method: 'deterministic', source: seg.source, quote: toSpan(nt, m.start, m.end).quote, segment: seg.text });
        break;
      }
    }
  }
  return labels;
}

export { reasonApplies };
