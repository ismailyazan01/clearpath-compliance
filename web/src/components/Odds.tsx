import { useMemo, type ReactNode } from 'react';
import type { ReviewState, Submission } from '../../../src/review/model.js';
import { STAGE_LABEL, type Source, type Stage } from '../../../src/review/pipeline.js';
import { fitChain, type ChainFit, type State, type Variant } from '../../../src/review/probability.js';
import { addCalendarDays } from '../../../src/review/time.js';
import { href } from '../router';
import { num, plural, todayIso } from '../lib/format';
import { prob, range, stateLabel } from '../lib/prob';
import { useTransitions } from './Pipeline';

/** The chain fitted to the moves of these items since `days` ago (all history when undefined). */
export function useChain(s: ReviewState, items: Submission[], days: number | undefined, variant: Variant = 'stage'): ChainFit {
  const all = useTransitions(s);
  const ids = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const scoped = useMemo(() => all.filter((t) => ids.has(t.itemId)), [all, ids]);
  const today = todayIso();
  const tz = s.settings.timeZone;
  const from = days === undefined ? undefined : addCalendarDays(today, -days);
  return useMemo(() => fitChain(scoped, { today, timeZone: tz, from, variant }), [scoped, today, tz, from, variant]);
}

/** Words inside math, set upright in the page's own face (like \text{} in TeX). */
export const T = ({ children }: { children: ReactNode }) => <span className="tx">{children}</span>;

/** Math set in the page's text: variables in italics. */
export function M({ children, block }: { children: ReactNode; block?: boolean }) {
  return block ? <div className="math display">{children}</div> : <span className="math">{children}</span>;
}

const MODEL = '/pipeline/model';

/**
 * A few lines of the probability model for a stage or a move on the pipeline: the chance of each
 * next move, and where items in the stage end up. Aggregate only, never shown on an item.
 */
export function Odds({ fit, stage, to }: { fit: ChainFit; stage: Source; to?: Stage }) {
  const st = stage as State;
  if (!fit.states.includes(st)) {
    return <p className="odds-note small faint">The probability model ends at a decision, so it has nothing to say past {STAGE_LABEL[stage].toLowerCase()}. <a href={href(MODEL)}>About the model</a></p>;
  }
  const n = fit.exits[st];
  const from = STAGE_LABEL[stage];
  const foot = <span className="small faint">A Markov chain fitted to {plural(fit.moves, 'move')} in the period. <a href={href(MODEL)}>How it is worked out</a></span>;
  if (to) {
    const key = to === 'live' ? 'approved' : to;
    const e = fit.step[st][key];
    if (!e) return null;
    return (
      <div className="odds" aria-label="Probability of this move">
        <div className="odds-row">
          <M>P(<i>next</i> = <T>{stateLabel(key)}</T> | <T>{from}</T>) = {prob(e.mean)}</M>
          <span className="faint">95% interval {range(e)}, from {fit.counts[st][key] ?? 0} of {plural(n, 'move')} out of {from.toLowerCase()}</span>
        </div>
        {foot}
      </div>
    );
  }
  if (n === 0) {
    return <div className="odds"><span className="muted">No moves out of {from.toLowerCase()} in this period, so the model has only its prior to go on.</span>{foot}</div>;
  }
  const next = Object.entries(fit.step[st]).sort((a, b) => b[1].mean - a[1].mean);
  const out = fit.outcome[st].approved, days = fit.days[st];
  return (
    <div className="odds" aria-label="Probabilities from this stage">
      <div className="odds-row">
        <M>P(<i>next</i> | <T>{from}</T>)</M>
        <span className="chips">
          {next.map(([j, e]) => (
            <span key={j} className="chip" title={`95% interval ${range(e)}; ${fit.counts[st][j] ?? 0} of ${n} moves`}>
              {stateLabel(j)} <b>{prob(e.mean)}</b>
            </span>
          ))}
        </span>
      </div>
      <div className="odds-row">
        <M>P(<T>ends approved</T> | <T>{from}</T>) = {prob(out.mean)}</M>
        <span className="faint">95% interval {range(out)}</span>
        <M>E[<T>business days to a decision</T>] = {num(days.mean)}</M>
      </div>
      {foot}
    </div>
  );
}
