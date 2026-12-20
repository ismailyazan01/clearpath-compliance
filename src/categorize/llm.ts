// Optional, OFF by default. A locally hosted model (Ollama) may ADD reason labels that the
// deterministic patterns missed. It can never remove a label, and every label it proposes must
// (1) use an ID from the fixed taxonomy and (2) quote text that exists verbatim in the feedback,
// checked by code. Anything else is discarded and counted.

import type { HistoricalItem, ReasonLabel, ReferenceData } from '../types.js';
import { normalize, toSpan } from '../util/text.js';
import { feedbackSegments, reasonApplies, type FeedbackSegment } from './feedback.js';

export interface LlmConfig { provider: 'none' | 'ollama'; model?: string; url?: string }
export interface LlmStats { calls: number; malformedResponses: number; proposed: number; accepted: number; discardedUnknownReason: number; discardedQuoteNotFound: number; discardedDuplicate: number }

export interface RawProposal { reason_id: string; quote: string }
/** Returns proposals per segment, or null when the model's answer could not be read (counted; adds nothing). */
export type Classifier = (segments: FeedbackSegment[], ref: ReferenceData) => Promise<RawProposal[][] | null>;

export function newLlmStats(): LlmStats {
  return { calls: 0, malformedResponses: 0, proposed: 0, accepted: 0, discardedUnknownReason: 0, discardedQuoteNotFound: 0, discardedDuplicate: 0 };
}

/** Locate `quote` inside `segment` after normalization and return the verbatim original text, or undefined. */
export function verifyQuote(segment: string, quote: string): string | undefined {
  const q = normalize(quote).text;
  if (q.length < 3) return undefined;
  const nt = normalize(segment);
  const i = nt.text.indexOf(q);
  if (i < 0) return undefined;
  return toSpan(nt, i, i + q.length).quote;
}

export async function categorizeWithLlm(
  item: HistoricalItem, ref: ReferenceData, existing: ReasonLabel[], classify: Classifier, stats: LlmStats,
): Promise<ReasonLabel[]> {
  const segments = feedbackSegments(item);
  if (segments.length === 0) return [];
  const criteria = new Map(ref.criteria.map((c) => [c.id, c]));
  const reasons = new Map(ref.reasons.map((r) => [r.id, r]));
  stats.calls++;
  const proposals = await classify(segments, ref);
  if (!proposals) { stats.malformedResponses++; return []; }
  const out: ReasonLabel[] = [];
  proposals.forEach((list, i) => {
    const seg = segments[i];
    for (const p of list ?? []) {
      stats.proposed++;
      const r = reasons.get(String(p.reason_id));
      if (!r || !reasonApplies(r, item, criteria)) { stats.discardedUnknownReason++; continue; }
      const quote = verifyQuote(seg.text, String(p.quote ?? ''));
      if (!quote) { stats.discardedQuoteNotFound++; continue; }
      const dup = [...existing, ...out].some((l) => l.reasonId === r.id && l.source === seg.source && l.segment === seg.text);
      if (dup) { stats.discardedDuplicate++; continue; }
      out.push({ reasonId: r.id, method: 'llm', source: seg.source, quote, segment: seg.text });
      stats.accepted++;
    }
  });
  return out;
}

/** Ollama classifier: one request per item, temperature 0 and a fixed seed for repeatability. */
export function ollamaClassifier(cfg: LlmConfig): Classifier {
  const url = (cfg.url ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  if (!cfg.model) throw new Error('--llm-model is required with --llm ollama');
  return async (segments, ref) => {
    const taxonomy = ref.reasons.map((r) => `${r.id}: ${r.title}`).join('\n');
    const numbered = segments.map((s, i) => `[${i}] ${s.text}`).join('\n');
    const prompt = [
      'You label compliance reviewer feedback with reasons from a FIXED list. Use only these reason IDs:',
      taxonomy,
      '',
      'For each numbered feedback line below, return the reasons it states. For every reason, copy the exact words from that line that show it (a short verbatim quote). If a line states no reason, return an empty list for it. Do not infer reasons that are not written.',
      'Respond with JSON only: {"lines":[{"line":0,"labels":[{"reason_id":"...","quote":"..."}]}]}',
      '',
      numbered,
    ].join('\n');
    let res: Response;
    try {
      res = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, stream: false, format: 'json', options: { temperature: 0, seed: 0 }, messages: [{ role: 'user', content: prompt }] }),
      });
    } catch (e) {
      throw new Error(`Could not reach the local model at ${url} (${(e as Error).message}). The audit stopped; no outputs were written.`);
    }
    if (!res.ok) throw new Error(`Local model request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { message?: { content?: string } };
    let parsed: { lines?: { line: number; labels?: RawProposal[] }[] };
    try { parsed = JSON.parse(body.message?.content ?? ''); } catch { return null; }
    if (!parsed || !Array.isArray(parsed.lines)) return null;
    const out: RawProposal[][] = segments.map(() => []);
    for (const l of parsed.lines ?? []) {
      if (Number.isInteger(l.line) && l.line >= 0 && l.line < out.length && Array.isArray(l.labels)) out[l.line] = l.labels;
    }
    return out;
  };
}
