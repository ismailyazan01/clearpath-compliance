import { describe, expect, it } from 'vitest';
import { generateSeed } from '../../src/review/demo/seed.js';
import { transitions, type Transition } from '../../src/review/pipeline.js';
import { absorb, allowedOf, fitChain, statesOf, type State } from '../../src/review/probability.js';
import { addCalendarDays, businessDate } from '../../src/review/time.js';
import { human, ref } from './helpers.js';

const NOW = '2026-12-18T16:00:00.000Z';
const TZ = 'America/Chicago';

describe('probability model', () => {
  const s = generateSeed({ now: NOW, ref, human });
  const today = businessDate(NOW, s.settings.timeZone);
  const all = transitions(s, today);
  const fit = fitChain(all, { today, timeZone: TZ, from: addCalendarDays(today, -90), draws: 1500 });

  const byRound = fitChain(all, { today, timeZone: TZ, from: addCalendarDays(today, -90), draws: 1500, variant: 'round' });

  it('only ever sees moves the workflow allows', () => {
    for (const f of [fit, byRound]) {
      const allowed = allowedOf(f.variant);
      for (const st of f.states) expect([st, [...f.support[st]].sort()]).toEqual([st, [...allowed[st]].sort()]);
    }
  });

  it('gives each stage one-step chances that sum to one, each inside its interval', () => {
    for (const st of fit.states) {
      const row = Object.values(fit.step[st]);
      expect(row.reduce((a, e) => a + e!.mean, 0)).toBeCloseTo(1, 10);
      for (const e of row) { expect(e!.lo).toBeLessThanOrEqual(e!.mean); expect(e!.mean).toBeLessThanOrEqual(e!.hi); }
    }
  });

  it('counts every move out of a stage once', () => {
    for (const f of [fit, byRound]) {
      for (const st of f.states) expect(Object.values(f.counts[st]).reduce((a, n) => a + n, 0)).toBe(f.exits[st]);
      expect(f.states.reduce((a, st) => a + f.exits[st], 0)).toBe(f.moves);
    }
    // Splitting by round only relabels moves.
    expect(byRound.moves).toBe(fit.moves);
    expect(byRound.exits.review + byRound.exits['review:later']).toBe(fit.exits.review);
    expect(byRound.exits['review:later']).toBe(fit.memory.later.n);
    expect(fit.memory.first.n + fit.memory.later.n).toBe(fit.exits.review);
  });

  it('ends every review approved or closed', () => {
    for (const st of fit.states) {
      const o = fit.outcome[st];
      expect(o.approved.mean + o.closed.mean).toBeCloseTo(1, 9);
      expect(o.approved.lo).toBeLessThanOrEqual(o.approved.mean);
      expect(o.approved.mean).toBeLessThanOrEqual(o.approved.hi);
      expect(fit.days[st].mean).toBeGreaterThanOrEqual(0);
    }
    // Every path to a decision runs through the queue, so a new item has at least one round.
    expect(fit.rounds.new.lo).toBeGreaterThanOrEqual(1);
  });

  it('agrees with items walked through the chain', () => {
    for (const f of [fit, byRound]) {
      const { items, approved, formula } = f.simulation;
      expect(Math.abs(approved / items - formula)).toBeLessThan(0.015);
    }
  });

  it('gives the same numbers for the same log', () => {
    const again = fitChain(all, { today, timeZone: TZ, from: addCalendarDays(today, -90), draws: 1500 });
    expect(again).toEqual(fit);
  });

  it('solves a small chain by hand', () => {
    const states = statesOf('stage');
    const p = Object.fromEntries(states.map((st) => [st, {}])) as Record<State, Record<State, number>>;
    p.new = { queue: 1 };
    p.queue = { review: 1 };
    p.review = { approved: 0.6, changes: 0.3, closed: 0.1 };
    p.changes = { queue: 0.8, closed: 0.2 };
    p.draft = { queue: 1 }; p.escalated = { review: 1 }; p.second = { approved: 1 };
    const tau = { new: 0, draft: 0, queue: 1, review: 2, escalated: 0, second: 0, changes: 3 };
    const { N, B, t } = absorb(states, p, tau);
    const iNew = states.indexOf('new'), iQueue = states.indexOf('queue');
    // a = 0.6 + 0.3 * 0.8 * a, so a = 0.6 / 0.76; visits to the queue v = 1 / 0.76.
    expect(B[iNew][0]).toBeCloseTo(0.6 / 0.76, 12);
    expect(N[iNew][iQueue]).toBeCloseTo(1 / 0.76, 12);
    expect(t[iNew]).toBeCloseTo((1 / 0.76) * (1 + 2 + 0.3 * 3), 12);
  });

  it('counts time in a stage, stays still open included', () => {
    const at = (d: string) => `${d}T15:00:00.000Z`;
    const moves: Transition[] = [
      { itemId: 'a', from: 'new', to: 'queue', at: at('2026-12-07') },
      { itemId: 'a', from: 'queue', to: 'review', at: at('2026-12-09') },
      { itemId: 'a', from: 'review', to: 'approved', at: at('2026-12-10') },
      { itemId: 'b', from: 'new', to: 'queue', at: at('2026-12-10') },
    ];
    const f = fitChain(moves, { today: '2026-12-11', timeZone: TZ, draws: 200 });
    expect(f.exits.queue).toBe(1);
    expect(f.exposure.queue).toBe(2 + 1);
    expect(f.exposure.review).toBe(1);
    expect(f.counts.review).toEqual({ approved: 1 });
    // A period starting mid-stay counts only the days inside it.
    const g = fitChain(moves, { today: '2026-12-11', timeZone: TZ, from: '2026-12-08', draws: 200 });
    expect(g.exposure.queue).toBe(1 + 1);
    expect(g.counts.new).toEqual({ queue: 1 });
    // The round variant sends a resubmission to the later-round queue.
    const r = fitChain([...moves.slice(0, 2), { itemId: 'a', from: 'review', to: 'changes', at: at('2026-12-10') }, { itemId: 'a', from: 'changes', to: 'queue', at: at('2026-12-11') }],
      { today: '2026-12-11', timeZone: TZ, draws: 50, variant: 'round' });
    expect(r.counts.changes).toEqual({ 'queue:later': 1 });
    expect(r.observed).toEqual({ entered: 1, decided: 0, approved: 0, rounds: undefined, days: undefined });
  });
});
