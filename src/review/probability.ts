// A probability model of the review pipeline, estimated from the audit log. Descriptive only:
// nothing in the workflow calls it, so it can't approve, block or rank an item. Pure: the web app
// and the tests run the same code.
//
// The chain. An item's state moves as a Markov chain: the chance of each next state depends only
// on the state it is in. Approved and Closed end a review (absorbing); the other states are
// transient. Two variants: "stage", where the states are the pipeline's stages, and "round", which
// also splits In queue, In review, Escalated and Second approval into a first round and later
// rounds, because a resubmission can behave differently from a first submission. The moves out of
// state i follow a categorical distribution p_i over the moves the workflow allows from i.
//
// Estimation. n_ij counts the moves from i to j in the period. The prior on p_i is
// Dirichlet(1/2, ..., 1/2) over the allowed moves (Jeffreys), so the posterior is
// Dirichlet(n_ij + 1/2). Writing the one-step matrix as P = [Q R; 0 I], the fundamental matrix
// N = (I - Q)^-1 holds the expected visits to each state, B = N R the chance of each outcome, and
// t = N tau the expected business days to a decision, where tau_i is the mean business days per
// stay in state i. tau_i is the time spent in the state, stays still open included, over the moves
// out of it: the maximum-likelihood estimate for exponential stays, which counts the items still
// waiting instead of dropping them. Its posterior is 1 / Gamma(moves out, time in state).
//
// Uncertainty. Draws from the posterior with a fixed seed (the same log gives the same numbers),
// each pushed through N, B and t. Intervals are the 2.5th and 97.5th percentiles of the draws. Point
// estimates are the posterior mean for one-step chances and the posterior median for everything
// computed from them, since those are skewed.

import type { Stage, Transition } from './pipeline.js';
import { businessDate, businessDaysBetween } from './time.js';
import { Rng } from '../util/rng.js';
import { normalCdf, quantile, sampleDirichlet, sampleGamma, twoProportionZ } from '../util/stats.js';

export type Variant = 'stage' | 'round';
export type Outcome = 'approved' | 'closed';
export const OUTCOMES: Outcome[] = ['approved', 'closed'];
export type Open = 'new' | 'draft' | 'queue' | 'review' | 'escalated' | 'second' | 'changes';
/** A state: an open stage, or in the round variant a stage on a later round, such as "review:later". */
export type State = string;

const OPEN: Open[] = ['new', 'draft', 'queue', 'review', 'escalated', 'second', 'changes'];
/** The stages the round variant splits into a first round and later rounds. */
export const SPLIT: Open[] = ['queue', 'review', 'escalated', 'second'];

/**
 * The moves the workflow allows out of each stage (src/review/workflow.ts). Every action a
 * reviewer takes on a queued item starts the review first, and a template match is logged as
 * submitted before it is approved, so every path to a decision runs through In queue.
 */
export const ALLOWED: Record<Open, (Open | Outcome)[]> = {
  new: ['draft', 'queue'],
  draft: ['queue', 'closed'],
  queue: ['review', 'approved', 'closed'],
  review: ['approved', 'second', 'changes', 'escalated', 'closed'],
  escalated: ['review', 'closed'],
  second: ['approved', 'review', 'closed'],
  changes: ['queue', 'closed'],
};

const later = (st: string) => `${st}:later`;
export const stageOfState = (st: State) => st.split(':')[0] as Open | Outcome;
export const isLater = (st: State) => st.endsWith(':later');

/** The transient states of a variant, in display order. */
export function statesOf(v: Variant): State[] {
  return v === 'stage' ? [...OPEN] : [...OPEN, ...SPLIT.map(later)];
}

/** The moves the workflow allows out of each state of a variant. */
export function allowedOf(v: Variant): Record<State, State[]> {
  if (v === 'stage') return Object.fromEntries(OPEN.map((st) => [st, [...ALLOWED[st]]]));
  const out: Record<State, State[]> = {};
  for (const st of OPEN) out[st] = ALLOWED[st].map((d) => (st === 'changes' && d === 'queue' ? later(d) : d));
  for (const st of SPLIT) out[later(st)] = ALLOWED[st].map((d) => ((SPLIT as string[]).includes(d) ? later(d) : d));
  return out;
}

export interface Estimate { mean: number; lo: number; hi: number }

export interface MemoryCheck {
  /** Moves out of In review on an item's first round, and how many were approvals (alone or pending a co-sign). */
  first: { n: number; approved: number };
  later: { n: number; approved: number };
  z: number;
  /** Two-sided p-value for "the approval chance is the same in every round". */
  p: number;
  /** Too few moves in either group to test. */
  thin: boolean;
}

/** What happened to the items that entered in the period, for checking the model against. */
export interface Observed { entered: number; decided: number; approved: number; rounds?: number; days?: number }

export interface ChainFit {
  variant: Variant;
  /** First business date counted; undefined for all history. */
  from?: string;
  today: string;
  prior: number;
  draws: number;
  seed: number;
  moves: number;
  states: State[];
  support: Record<State, State[]>;
  counts: Record<State, Record<State, number>>;
  /** Moves out of each state in the period. */
  exits: Record<State, number>;
  /** Business days items spent in each state in the period, stays still open included. */
  exposure: Record<State, number>;
  /** One-step chances: posterior mean and 95% interval. */
  step: Record<State, Record<State, Estimate>>;
  /** Mean business days per stay; New has no stay, and a state nobody has been in has no estimate. */
  stay: Record<State, Estimate | undefined>;
  /** Chance of ending approved or closed, from each state. */
  outcome: Record<State, Record<Outcome, Estimate>>;
  /** Expected visits to each state (the fundamental matrix N), posterior median. */
  visits: Record<State, Record<State, number>>;
  /** Expected rounds of review still to start: visits to In queue, any round. */
  rounds: Record<State, Estimate>;
  /** Expected business days to a decision. */
  days: Record<State, Estimate>;
  memory: MemoryCheck;
  observed: Observed;
  /** Items walked through the chain at the posterior mean, against the formula. */
  simulation: { items: number; approved: number; formula: number };
}

export interface FitOptions {
  today: string;
  timeZone: string;
  /** First business date counted; leave out for all history. */
  from?: string;
  variant?: Variant;
  draws?: number;
  seed?: number;
  prior?: number;
}

/** Solve A X = B by Gaussian elimination with partial pivoting. */
export function solve(A: number[][], B: number[][]): number[][] {
  const n = A.length, m = B[0].length;
  const a = A.map((r, i) => [...r, ...B[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let k = c; k < n + m; k++) a[c][k] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c || a[r][c] === 0) continue;
      const f = a[r][c];
      for (let k = c; k < n + m; k++) a[r][k] -= f * a[c][k];
    }
  }
  return a.map((r) => r.slice(n));
}

/** The fundamental matrix N, the outcome chances B = N R and the expected time t = N tau. */
export function absorb(states: State[], p: Record<State, Record<State, number>>, tau: Record<State, number>) {
  const I_Q = states.map((i, a) => states.map((j, b) => (a === b ? 1 : 0) - (p[i][j] ?? 0)));
  const N = solve(I_Q, states.map((_, a) => states.map((__, b) => (a === b ? 1 : 0))));
  const B = N.map((row) => OUTCOMES.map((o) => row.reduce((acc, v, b) => acc + v * (p[states[b]][o] ?? 0), 0)));
  const t = N.map((row) => row.reduce((acc, v, b) => acc + v * (tau[states[b]] ?? 0), 0));
  return { N, B, t };
}

/**
 * Fit the chain to the moves of a set of items. `moves` is every move of those items, all history,
 * in time order (transitions() from pipeline.ts). Only moves on or after `from` are counted; the
 * earlier ones say where each item was, since when, and on which round.
 */
export function fitChain(moves: Transition[], o: FitOptions): ChainFit {
  const variant = o.variant ?? 'stage', prior = o.prior ?? 0.5, draws = o.draws ?? 2000, seed = o.seed ?? 1;
  const { timeZone: tz, from, today } = o;
  const dates = new Map<string, string>();
  const day = (instant: string) => { let d = dates.get(instant); if (!d) { d = businessDate(instant, tz); dates.set(instant, d); } return d; };
  const inPeriod = (instant: string) => !from || day(instant) >= from;
  const stayDays = (since: string, until: string) => {
    const a = day(since), b = day(until);
    if (from && b < from) return 0;
    return businessDaysBetween(from && a < from ? from : a, b);
  };

  const states = statesOf(variant);
  const transient = new Set(states);
  const support = allowedOf(variant);
  const zero = () => Object.fromEntries(states.map((st) => [st, 0])) as Record<State, number>;
  const counts = Object.fromEntries(states.map((st) => [st, {}])) as Record<State, Record<State, number>>;
  const exits = zero(), exposure = zero();
  const memory = { first: { n: 0, approved: 0 }, later: { n: 0, approved: 0 } };
  const observed = new Map<string, { entered: string; rounds: number; end?: { at: string; to: string } }>();

  const where = new Map<string, { state: State; since: string }>();
  const rounds = new Map<string, number>();
  const stateOf = (stage: Stage | 'new', round: number): State => {
    const st = stage === 'live' ? 'approved' : stage;
    return variant === 'round' && round > 1 && (SPLIT as string[]).includes(st) ? later(st) : st;
  };
  let counted = 0;
  for (const t of moves) {
    const before = rounds.get(t.itemId) ?? 0;
    const after = t.to === 'queue' ? before + 1 : before;
    rounds.set(t.itemId, after);
    const fromState = stateOf(t.from, before), toState = stateOf(t.to, after);
    const was = where.get(t.itemId);
    where.set(t.itemId, { state: toState, since: t.at });

    if (t.from === 'new' && inPeriod(t.at)) observed.set(t.itemId, { entered: t.at, rounds: 0 });
    const ob = observed.get(t.itemId);
    if (ob && !ob.end) {
      if (t.to === 'queue') ob.rounds++;
      if (t.to === 'approved' || t.to === 'live' || t.to === 'closed') ob.end = { at: t.at, to: t.to };
    }

    if (!transient.has(fromState)) continue;
    if (fromState !== 'new' && was) exposure[fromState] += stayDays(was.since, t.at);
    if (!inPeriod(t.at)) continue;
    if (!support[fromState].includes(toState)) support[fromState].push(toState);
    counts[fromState][toState] = (counts[fromState][toState] ?? 0) + 1;
    exits[fromState]++;
    counted++;
    if (t.from === 'review') {
      const g = before <= 1 ? memory.first : memory.later;
      g.n++;
      if (t.to === 'approved' || t.to === 'second') g.approved++;
    }
  }
  // Stays still open count toward the time in a state, up to today.
  for (const w of where.values()) if (transient.has(w.state) && w.state !== 'new') exposure[w.state] += stayDays(w.since, today);

  // Posterior draws, each pushed through the chain.
  const alpha = Object.fromEntries(states.map((st) => [st, support[st].map((j) => (counts[st][j] ?? 0) + prior)])) as Record<State, number[]>;
  const rng = new Rng(seed);
  const stepDraws = Object.fromEntries(states.map((st) => [st, support[st].map(() => [] as number[])])) as Record<State, number[][]>;
  const stayDraws = Object.fromEntries(states.map((st) => [st, [] as number[]])) as Record<State, number[]>;
  const outDraws = states.map(() => OUTCOMES.map(() => [] as number[]));
  const visitDraws = states.map(() => states.map(() => [] as number[]));
  const dayDraws = states.map(() => [] as number[]);
  const queues = states.map((st, b) => (stageOfState(st) === 'queue' ? b : -1)).filter((b) => b >= 0);
  const roundDraws = states.map(() => [] as number[]);
  for (let d = 0; d < draws; d++) {
    const p: Record<State, Record<State, number>> = {};
    const tau: Record<State, number> = {};
    for (const st of states) {
      const x = sampleDirichlet(rng, alpha[st]);
      p[st] = {};
      support[st].forEach((j, k) => { p[st][j] = x[k]; stepDraws[st][k].push(x[k]); });
      if (st === 'new') { tau[st] = 0; continue; }
      // Mean stay 1/lambda with lambda ~ Gamma(moves out, time in state); shape 1/2 while nobody has left.
      const e = exits[st], E = exposure[st];
      tau[st] = E === 0 ? 0 : E / sampleGamma(rng, e > 0 ? e : prior);
      stayDraws[st].push(tau[st]);
    }
    const { N, B, t } = absorb(states, p, tau);
    states.forEach((_, a) => {
      OUTCOMES.forEach((__, k) => outDraws[a][k].push(B[a][k]));
      states.forEach((___, b) => visitDraws[a][b].push(N[a][b]));
      dayDraws[a].push(t[a]);
      roundDraws[a].push(queues.reduce((acc, b) => acc + N[a][b], 0));
    });
  }
  const summary = (xs: number[], mean?: number): Estimate => {
    const s = [...xs].sort((a, b) => a - b);
    return { mean: mean ?? quantile(s, 0.5), lo: quantile(s, 0.025), hi: quantile(s, 0.975) };
  };
  const median = (xs: number[]) => quantile([...xs].sort((a, b) => a - b), 0.5);
  const byState = <V>(f: (st: State, a: number) => V) => Object.fromEntries(states.map((st, a) => [st, f(st, a)])) as Record<State, V>;

  const step = byState((st) => {
    const total = alpha[st].reduce((a, b) => a + b, 0);
    return Object.fromEntries(support[st].map((j, k) => [j, summary(stepDraws[st][k], alpha[st][k] / total)])) as Record<State, Estimate>;
  });

  // Check the formula by walking items through the chain at the posterior mean.
  const mean = byState((st) => Object.fromEntries(support[st].map((j) => [j, step[st][j].mean])) as Record<State, number>);
  const formula = absorb(states, mean, {}).B[0][0];
  const walk = new Rng(seed + 1);
  const items = 10000;
  let approvedWalks = 0;
  for (let i = 0; i < items; i++) {
    let at: State = 'new';
    for (let hops = 0; transient.has(at) && hops < 1000; hops++) {
      let r = walk.next();
      const row = support[at];
      let to = row[row.length - 1];
      for (const j of row) { r -= mean[at][j] ?? 0; if (r < 0) { to = j; break; } }
      at = to;
    }
    if (at === 'approved') approvedWalks++;
  }

  const decided = [...observed.values()].filter((x) => x.end);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
  const z = twoProportionZ(memory.first.approved, memory.first.n, memory.later.approved, memory.later.n);
  return {
    variant, from, today, prior, draws, seed, moves: counted, states, support, counts, exits, exposure, step,
    stay: byState((st) => (st === 'new' || (exits[st] === 0 && exposure[st] === 0) ? undefined : summary(stayDraws[st]))),
    outcome: byState((_, a) => ({ approved: summary(outDraws[a][0]), closed: summary(outDraws[a][1]) })),
    visits: byState((_, a) => Object.fromEntries(states.map((j, b) => [j, median(visitDraws[a][b])])) as Record<State, number>),
    rounds: byState((_, a) => summary(roundDraws[a])),
    days: byState((_, a) => summary(dayDraws[a])),
    memory: { ...memory, z, p: 2 * (1 - normalCdf(Math.abs(z))), thin: memory.first.n < 10 || memory.later.n < 10 },
    observed: {
      entered: observed.size, decided: decided.length, approved: decided.filter((x) => x.end!.to !== 'closed').length,
      rounds: avg(decided.map((x) => x.rounds)),
      days: avg(decided.map((x) => businessDaysBetween(day(x.entered), day(x.end!.at)))),
    },
    simulation: { items, approved: approvedWalks, formula },
  };
}
