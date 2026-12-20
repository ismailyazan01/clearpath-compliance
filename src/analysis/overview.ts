// Dataset overview (also the "before" baseline: volume, rounds, turnaround).

import type { ItemFinding } from '../types.js';
import { daysBetween } from '../util/dates.js';
import { mean, median, round } from '../util/stats.js';

export function overview(findings: ItemFinding[]) {
  const count = (key: (f: ItemFinding) => string | undefined) => {
    const m = new Map<string, number>();
    for (const f of findings) { const k = key(f) ?? '(unknown)'; m.set(k, (m.get(k) ?? 0) + 1); }
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
  };
  const turnaround = findings
    .filter((f) => f.item.dateIn && f.item.decisionDate && f.item.decisionDateSource === 'approved_date')
    .map((f) => daysBetween(f.item.dateIn!, f.item.decisionDate!))
    .filter((d) => d >= 0);
  const rounds = findings.map((f) => f.item.rounds).filter((r): r is number => r !== undefined);
  const dates = findings.map((f) => f.item.decisionDate ?? f.item.dateIn).filter(Boolean).sort() as string[];
  return {
    items: findings.length,
    dateRange: dates.length ? [dates[0], dates[dates.length - 1]] : undefined,
    byDecision: count((f) => f.item.decision),
    byProduct: count((f) => f.item.product),
    byChannel: count((f) => f.item.channel),
    byYear: count((f) => (f.item.decisionDate ?? f.item.dateIn)?.slice(0, 4)),
    medianTurnaroundDays: median(turnaround),
    meanRounds: rounds.length ? round(mean(rounds)!, 2) : undefined,
    hardStatus: count((f) => (f.item.decision === 'approved' || f.item.decision === 'approved_with_conditions' || f.item.decision === 'rejected') ? f.hard.status : undefined),
  };
}
