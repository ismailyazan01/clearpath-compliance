import { describe, expect, it } from 'vitest';
import { generateSeed } from '../../src/review/demo/seed.js';
import { IN_REVIEW, pipeline, stageOf, stagesByWeek, STAGES, transitions } from '../../src/review/pipeline.js';
import { addCalendarDays, businessDate } from '../../src/review/time.js';
import { human, ref } from './helpers.js';

const NOW = '2026-12-18T16:00:00.000Z';

describe('pipeline', () => {
  const s = generateSeed({ now: NOW, ref, human });
  const today = businessDate(NOW, s.settings.timeZone);
  const all = transitions(s, today);

  it('replays the audit log to the stage every item is in now', () => {
    const last = new Map<string, string>();
    for (const t of all) last.set(t.itemId, t.to);
    for (const item of s.items) expect([item.id, last.get(item.id)]).toEqual([item.id, stageOf(item, today)]);
  });

  it('chains every move from the stage before it', () => {
    const at = new Map<string, string>();
    for (const t of all) {
      expect(t.from).toBe(at.get(t.itemId) ?? 'new');
      expect(t.to).not.toBe(t.from);
      at.set(t.itemId, t.to);
    }
  });

  it('counts each item in exactly one stage, and flows only inside the period', () => {
    const from = addCalendarDays(today, -30);
    const p = pipeline(s, s.items, today, from, all);
    expect(STAGES.reduce((n, st) => n + p.stages[st].items.length, 0)).toBe(s.items.length);
    expect(p.moves.every((t) => businessDate(t.at, s.settings.timeZone) >= from)).toBe(true);
    expect(p.flows.reduce((n, f) => n + f.n, 0)).toBe(p.moves.length);
    // The demo history has rework: some items go back from review to the requester.
    expect(p.flows.find((f) => f.from === 'review' && f.to === 'changes')?.n).toBeGreaterThan(0);
  });

  it('scopes to the items given', () => {
    const mine = s.items.filter((i) => i.requesterId === 'u-jortiz');
    const p = pipeline(s, mine, today, addCalendarDays(today, -90), all);
    expect(p.moves.every((t) => mine.some((i) => i.id === t.itemId))).toBe(true);
    expect(STAGES.reduce((n, st) => n + p.stages[st].items.length, 0)).toBe(mine.length);
  });

  it('counts the stages at the end of each week, ending with now', () => {
    const weeks = stagesByWeek(s, today, NOW, 8, all);
    expect(weeks).toHaveLength(8);
    expect(weeks.at(-1)!.week <= today).toBe(true);
    const now = pipeline(s, s.items, today, today, all);
    for (const st of IN_REVIEW) expect(weeks.at(-1)!.counts[st]).toBe(now.stages[st].items.length);
    expect(weeks.every((w) => STAGES.reduce((n, st) => n + w.counts[st], 0) <= s.items.length)).toBe(true);
  });
});
