import { useMemo, useState, type ReactNode } from 'react';
import { rulePerformance } from '../../../src/review/metrics.js';
import { allowedOf, OUTCOMES, statesOf, type ChainFit, type State, type Variant } from '../../../src/review/probability.js';
import { isCompliance, visibleItems } from '../../../src/review/workflow.js';
import { JUDGMENT_DEFAULTS } from '../../../src/model/defaults.js';
import { binomialRange } from '../../../src/util/stats.js';
import { currentRef, useStore } from '../store';
import { home, href } from '../router';
import { num, pct, plural } from '../lib/format';
import { prob, range, stateLabel } from '../lib/prob';
import { M, T, useChain } from '../components/Odds';
import { Lozenge, Note, PageHead, Panel, Seg, Stat } from '../components/ui';

type Period = 30 | 90 | 0;
const PERIODS: [Period, string][] = [[30, '30 days'], [90, '90 days'], [0, 'All history']];
const VARIANTS: [Variant, string][] = [['stage', 'By stage'], ['round', 'By stage and round']];

/** Sequential bins, one hue light to dark, with text that keeps 4.5:1 contrast on each. */
const BINS: { below: number; label: string; bg: string; fg: string }[] = [
  { below: 0.1, label: 'Under 10%', bg: '#e9f2ff', fg: 'var(--text)' },
  { below: 0.3, label: '10 to 30%', bg: '#cce0ff', fg: 'var(--text)' },
  { below: 0.5, label: '30 to 50%', bg: '#85b8ff', fg: 'var(--text)' },
  { below: 0.75, label: '50 to 75%', bg: '#0c66e4', fg: '#fff' },
  { below: Infinity, label: '75% and up', bg: '#0055cc', fg: '#fff' },
];
const bin = (p: number) => BINS.find((b) => p < b.below)!;

export function ModelPage() {
  const { s, me } = useStore();
  const items = useMemo(() => (me ? visibleItems(s, me) : []), [s, me]);
  const [period, setPeriod] = useState<Period>(90);
  const [variant, setVariant] = useState<Variant>('stage');
  const days = period || undefined;
  const byStage = useChain(s, items, days, 'stage');
  const byRound = useChain(s, items, days, 'round');
  if (!me) return null;
  const fit = variant === 'stage' ? byStage : byRound;
  const own = !isCompliance(me) && me.role !== 'legal';
  const when = period ? `the last ${period} days` : 'all history';

  return (
    <div className="stack loose model-page">
      <PageHead title="Probability model" crumbs={[['ClearPath Review', href(home(me))], ['Pipeline', href('/pipeline')], ['Probability model']]}
        lede="A Markov chain fitted to the audit log: the chance of each next move, where items end up, and how long it takes. It describes the pipeline. Nothing in the workflow reads it, so it never approves, blocks or ranks an item, and it isn't shown on an item someone is deciding.">
        <Seg label="Model" value={variant} onChange={setVariant} options={VARIANTS} />
        <Seg label="Period" value={period} onChange={setPeriod} options={PERIODS} />
      </PageHead>
      {own && <Note>Fitted to your items only, so the intervals are wider than the team's.</Note>}

      <div className="stats">
        <Stat label="A new item ends approved" value={prob(fit.outcome.new.approved.mean)} sub={`95% interval ${range(fit.outcome.new.approved)}`} />
        <Stat label="Rounds of review per new item" value={num(fit.rounds.new.mean, 2)} sub={`95% interval ${range(fit.rounds.new, 'n')}`} />
        <Stat label="Business days to a decision" value={num(fit.days.new.mean)} sub={`95% interval ${range(fit.days.new, 'days')}`} />
        <Stat label="Moves in the fit" value={fit.moves.toLocaleString('en-US')} sub={`${plural(fit.observed.entered, 'item')} entered in ${when}`} />
      </div>

      <Theory fit={fit} />
      <StepMatrix fit={fit} variant={variant} />
      <Outcomes fit={fit} variant={variant} />
      <Stays fit={fit} variant={variant} />
      <Checks byStage={byStage} byRound={byRound} variant={variant} onRound={() => setVariant('round')} when={when} />
      <Elsewhere />
      <Limits />
    </div>
  );
}

// ---------------------------------------------------------------- The theory, step by step

function Theory({ fit }: { fit: ChainFit }) {
  const steps: [string, ReactNode][] = [
    ['States', <>
      Transient: New, Draft, In queue, In review, Escalated, Second approval and Changes requested.
      Absorbing: Approved (live counts as approved) and Closed.
      The round model also splits In queue, In review, Escalated and Second approval into a first round and later rounds.
    </>],
    ['Markov property', <>
      The next state depends only on the current one:
      <M block>P(<i>X</i><sub><i>t</i>+1</sub> = <i>j</i> | <i>X</i><sub><i>t</i></sub> = <i>i</i>, <i>X</i><sub><i>t</i>−1</sub>, …, <i>X</i><sub>0</sub>) = <i>p</i><sub><i>ij</i></sub></M>
      The check below tests this.
    </>],
    ['Counts and likelihood', <>
      <i>n</i><sub><i>ij</i></sub> is the number of moves from <i>i</i> to <i>j</i> in the period, read from the audit log.
      Each state's moves are multinomial:
      <M block>L(<i>p</i><sub><i>i</i></sub>) ∝ ∏<sub><i>j</i></sub> <i>p</i><sub><i>ij</i></sub><sup><i>n</i><sub><i>ij</i></sub></sup></M>
    </>],
    ['Prior and posterior', <>
      Over the <i>K</i><sub><i>i</i></sub> moves the workflow allows from <i>i</i>, a Jeffreys prior. A move the workflow doesn't allow has probability 0.
      <M block><i>p</i><sub><i>i</i></sub> ~ Dirichlet(½, …, ½) &nbsp;⇒&nbsp; <i>p</i><sub><i>i</i></sub> | <i>n</i> ~ Dirichlet(<i>n</i><sub><i>i</i>1</sub> + ½, …, <i>n</i><sub><i>iK</i></sub> + ½)</M>
      <M block><i>p̂</i><sub><i>ij</i></sub> = (<i>n</i><sub><i>ij</i></sub> + ½) / (<i>n</i><sub><i>i</i></sub> + <i>K</i><sub><i>i</i></sub>/2)</M>
    </>],
    ['Where items end up', <>
      Order the states transient first, so the one-step matrix splits into moves between transient states, <i>Q</i>, and moves to an outcome, <i>R</i>:
      <M block><i>P</i> = <Mat cells={[<i key="q">Q</i>, <i key="r">R</i>, '0', <i key="i">I</i>]} /> &nbsp;&nbsp; <i>N</i> = (<i>I</i> − <i>Q</i>)<sup>−1</sup> &nbsp;&nbsp; <i>B</i> = <i>N R</i></M>
      <i>N</i><sub><i>ij</i></sub> is the expected number of visits to <i>j</i> starting from <i>i</i>, and <M><i>B</i><sub><i>i</i>, <T>Approved</T></sub></M> the chance an item in <i>i</i> ends approved.
      Rounds are visits to In queue.
    </>],
    ['Time', <>
      <i>E</i><sub><i>i</i></sub> is the business days items spent in <i>i</i>, stays still open included, and <i>e</i><sub><i>i</i></sub> the moves out of it.
      For exponential stays the rate has posterior Gamma(<i>e</i><sub><i>i</i></sub>, <i>E</i><sub><i>i</i></sub>), so
      <M block><i>τ</i><sub><i>i</i></sub> = 1/<i>λ</i><sub><i>i</i></sub>, &nbsp; <i>λ</i><sub><i>i</i></sub> | <T>data</T> ~ Gamma(<i>e</i><sub><i>i</i></sub>, <i>E</i><sub><i>i</i></sub>) &nbsp;&nbsp; <i>t</i> = <i>N τ</i></M>
      Counting open stays keeps the items still waiting in the estimate instead of dropping them.
    </>],
    ['Uncertainty', <>
      {fit.draws.toLocaleString('en-US')} draws from the posterior, each pushed through <i>N</i>, <i>B</i> and <i>t</i>, with a fixed seed so the same log gives the same numbers.
      A 95% interval runs from the 2.5th to the 97.5th percentile of the draws.
      The point estimate is the posterior mean for a one-step chance and the posterior median for anything computed from them, since those are skewed.
    </>],
  ];
  return (
    <Panel title="The model">
      <ol className="theory">
        {steps.map(([t, body]) => <li key={t}><div className="t">{t}</div><div className="b">{body}</div></li>)}
      </ol>
    </Panel>
  );
}

function Mat({ cells }: { cells: ReactNode[] }) {
  return <span className="mat">{cells.map((c, i) => <span key={i}>{c}</span>)}</span>;
}

// ---------------------------------------------------------------- One step

function StepMatrix({ fit, variant }: { fit: ChainFit; variant: Variant }) {
  const [show, setShow] = useState<'chance' | 'moves'>('chance');
  const cols: State[] = [...statesOf(variant).filter((x) => x !== 'new'), ...OUTCOMES];
  const allowed = allowedOf(variant);
  return (
    <Panel title={<span>One step: <M>P(<i>next</i> = <i>j</i> | <i>now</i> = <i>i</i>)</M></span>}
      end={<Seg label="Show" value={show} onChange={setShow} options={[['chance', 'Chance'], ['moves', 'Moves']]} />}>
      <p className="muted" style={{ marginTop: -8 }}>Each row is a state and sums to 100%. A cell gives the posterior mean and its 95% interval. A blank cell is a move the workflow doesn't allow.</p>
      <div className="table">
        <table className="matrix">
          <caption className="visually-hidden">Chance of each next state from each state</caption>
          <thead><tr><th>From <span aria-hidden>\</span> to</th>{cols.map((c) => <th key={c} scope="col">{stateLabel(c, variant)}</th>)}<th className="num" scope="col">Moves out</th></tr></thead>
          <tbody>
            {fit.states.map((r) => (
              <tr key={r}>
                <th scope="row">{stateLabel(r, variant)}</th>
                {cols.map((c) => {
                  if (!allowed[r]?.includes(c) && !fit.support[r].includes(c)) return <td key={c} className="cell none" aria-label="Not allowed" />;
                  const e = fit.step[r][c], n = fit.counts[r][c] ?? 0;
                  const b = bin(e.mean);
                  return (
                    <td key={c} className="cell" style={{ background: b.bg, color: b.fg }}>
                      {show === 'chance'
                        ? <><span className="v">{prob(e.mean)}</span><span className="ci">{Math.round(e.lo * 100)}-{Math.round(e.hi * 100)}</span></>
                        : <><span className="v">{n}</span><span className="ci">of {fit.exits[r]}</span></>}
                    </td>
                  );
                })}
                <td className="num">{fit.exits[r]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="legend" aria-label="Shading">
        {BINS.map((b) => <span key={b.label}><i style={{ background: b.bg }} />{b.label}</span>)}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- Outcomes

function Outcomes({ fit, variant }: { fit: ChainFit; variant: Variant }) {
  const shown = fit.states.filter((st) => fit.exits[st] > 0 || st === 'new');
  // A dot plot needn't start at zero: the axis starts just below the lowest interval.
  const lowest = Math.min(...shown.map((st) => fit.outcome[st].approved.lo));
  const span = 1 - lowest;
  const tick = span <= 0.18 ? 0.02 : span <= 0.45 ? 0.05 : span <= 0.6 ? 0.1 : 0.2;
  const steps = Math.ceil(span / tick - 1e-9);
  const lo = Math.max(0, 1 - steps * tick);
  const ticks = Array.from({ length: Math.round((1 - lo) / tick) + 1 }, (_, i) => lo + i * tick);
  const W = 260, pad = 8;
  const x = (v: number) => pad + ((v - lo) / (1 - lo)) * (W - 2 * pad);
  return (
    <Panel title={<span>Where items end up: <M><i>B</i> = <i>N R</i></M> and <M><i>t</i> = <i>N τ</i></M></span>}>
      <p className="muted" style={{ marginTop: -8 }}>From each state, the chance of ending approved (dot) with its 95% interval (line), the rounds of review still to start, and the business days left to a decision.</p>
      <div className="table">
        <table className="outcomes">
          <thead>
            <tr>
              <th>From</th>
              <th style={{ width: W + 96 }}>
                <span>Ends approved</span>
                <svg className="axis" width={W} height={16} aria-hidden>
                  {ticks.map((t) => <text key={t} x={x(t)} y={12} textAnchor="middle">{Math.round(t * 100)}%</text>)}
                </svg>
              </th>
              <th className="num">Rounds still to start</th>
              <th className="num">Business days to a decision</th>
            </tr>
          </thead>
          <tbody>
            {fit.states.map((st) => {
              const o = fit.outcome[st].approved, r = fit.rounds[st], d = fit.days[st];
              const empty = fit.exits[st] === 0 && st !== 'new';
              return (
                <tr key={st}>
                  <th scope="row">{stateLabel(st, variant)}</th>
                  {empty ? <td className="faint" colSpan={3}>No moves out of this state in the period, so only the prior: nothing to report.</td> : (
                    <>
                      <td>
                        <span className="dot-row">
                          <svg width={W} height={20} role="img" aria-label={`${prob(o.mean)}, 95% interval ${range(o)}`}>
                            {ticks.map((t) => <line key={t} className="grid" x1={x(t)} x2={x(t)} y1={2} y2={18} />)}
                            <line className="whisker" x1={x(Math.max(lo, o.lo))} x2={x(o.hi)} y1={10} y2={10} />
                            <line className="whisker" x1={x(Math.max(lo, o.lo))} x2={x(Math.max(lo, o.lo))} y1={6} y2={14} />
                            <line className="whisker" x1={x(o.hi)} x2={x(o.hi)} y1={6} y2={14} />
                            <circle className="dot" cx={x(o.mean)} cy={10} r={4.5} />
                          </svg>
                          <span><b>{prob(o.mean)}</b> <span className="faint">{range(o)}</span></span>
                        </span>
                      </td>
                      <td className="num">{num(r.mean, 2)} <span className="faint">{range(r, 'n')}</span></td>
                      <td className="num">{num(d.mean)} <span className="faint">{range(d, 'days')}</span></td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details className="more">
        <summary>Show the fundamental matrix <i>N</i>: expected visits to each state</summary>
          <div className="table">
            <table className="matrix plain">
              <caption className="visually-hidden">Expected visits to each state</caption>
              <thead><tr><th>From <span aria-hidden>\</span> visits to</th>{fit.states.map((c) => <th key={c} scope="col" className="num">{stateLabel(c, variant)}</th>)}</tr></thead>
              <tbody>{fit.states.map((r) => (
                <tr key={r}><th scope="row">{stateLabel(r, variant)}</th>{fit.states.map((c) => { const v = fit.visits[r][c]; return <td key={c} className={`num${v < 0.005 ? ' faint' : ''}`}>{v.toFixed(2)}</td>; })}</tr>
              ))}</tbody>
            </table>
          </div>
      </details>
    </Panel>
  );
}

// ---------------------------------------------------------------- Stays

function Stays({ fit, variant }: { fit: ChainFit; variant: Variant }) {
  return (
    <Panel title={<span>Time in each state: <M><i>τ</i><sub><i>i</i></sub> = <i>E</i><sub><i>i</i></sub> / <i>e</i><sub><i>i</i></sub></M></span>}>
      <div className="table">
        <table>
          <thead><tr><th>State</th><th className="num">Moves out <M><i>e</i><sub><i>i</i></sub></M></th><th className="num">Business days in state <M><i>E</i><sub><i>i</i></sub></M></th><th className="num">Mean stay in business days</th></tr></thead>
          <tbody>{fit.states.filter((st) => st !== 'new').map((st) => {
            const e = fit.stay[st];
            return (
              <tr key={st}>
                <th scope="row">{stateLabel(st, variant)}</th>
                <td className="num">{fit.exits[st]}</td>
                <td className="num">{fit.exposure[st]}</td>
                <td className="num">{!e ? <span className="faint">-</span> : fit.exits[st] === 0 ? <span className="faint">Nobody has left yet</span> : <>{num(e.mean, 2)} <span className="faint">{range(e, 'n')}</span></>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className="small faint">Business days skip weekends; a stay that starts and ends on the same day counts as 0. New has no stay: it is the moment an item first appears.</p>
    </Panel>
  );
}

// ---------------------------------------------------------------- Checks

function Verdict({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <Lozenge tone={ok ? 'success' : 'removed'}>{children}</Lozenge>;
}

function Checks({ byStage, byRound, variant, onRound, when }: { byStage: ChainFit; byRound: ChainFit; variant: Variant; onRound: () => void; when: string }) {
  const m = byStage.memory, sim = (variant === 'stage' ? byStage : byRound).simulation, ob = byStage.observed;
  const rate = (k: number, n: number) => (n ? `${k} of ${n} (${pct(k / n)})` : 'none');
  const fails = !m.thin && m.p < 0.05;
  const simShare = sim.approved / sim.items;
  const row = (label: string, observed: ReactNode, f: (x: ChainFit) => ReactNode) => (
    <tr><th scope="row">{label}</th><td className="num">{observed}</td><td className="num">{f(byStage)}</td><td className="num">{f(byRound)}</td></tr>
  );
  return (
    <Panel title="Checking the model">
      <div className="checks">
        <section className="check-card">
          <div className="row" style={{ justifyContent: 'space-between' }}><h3>Does the round matter?</h3>{m.thin ? <Lozenge>Too few moves</Lozenge> : <Verdict ok={!fails}>{fails ? 'Markov property fails' : 'Holds'}</Verdict>}</div>
          <p>The stage model says a move out of In review doesn't depend on the round. Approvals (alone or pending a co-sign) out of In review:</p>
          <ul className="plain-list">
            <li>First round: <b>{rate(m.first.approved, m.first.n)}</b></li>
            <li>Later rounds: <b>{rate(m.later.approved, m.later.n)}</b></li>
          </ul>
          <p><M><i>z</i> = {num(m.z, 2).replace('-', '−')}, &nbsp;<i>p</i> {m.p < 0.001 ? '< 0.001' : `= ${num(m.p, 3)}`}</M> <span className="faint">(two-proportion test)</span></p>
          {fails && <p className="muted">A resubmission behaves differently from a first submission, so the stage alone doesn't fully predict the next move. The round model keeps rounds apart. {variant === 'stage' ? <button className="link" onClick={onRound}>Switch to it</button> : 'It is the one shown on this page now.'}</p>}
        </section>
        <section className="check-card">
          <div className="row" style={{ justifyContent: 'space-between' }}><h3>Formula against simulation</h3><Verdict ok={Math.abs(simShare - sim.formula) < 0.015}>{Math.abs(simShare - sim.formula) < 0.015 ? 'Agrees' : 'Disagrees'}</Verdict></div>
          <p>{sim.items.toLocaleString('en-US')} items walked one random move at a time through the {variant === 'stage' ? 'stage' : 'round'} model, at the posterior mean:</p>
          <ul className="plain-list">
            <li>Ended approved in the walk: <b>{pct(simShare, 1)}</b></li>
            <li><M><i>B</i><sub><T>New, Approved</T></sub></M> from <M><i>N R</i></M>: <b>{pct(sim.formula, 1)}</b></li>
          </ul>
          <p className="faint small">A walk of 10,000 has a standard error near {pct(Math.sqrt((sim.formula * (1 - sim.formula)) / sim.items), 1)}.</p>
        </section>
      </div>
      <h3 style={{ marginTop: 20 }}>Model against what happened</h3>
      <p className="muted">Items that entered in {when} and have reached a decision: {ob.decided} of {ob.entered}. Only decided items count, so the observed column leans toward the quick ones and its time is shorter than the models', which count the items still waiting.</p>
      <div className="table">
        <table>
          <thead><tr><th>For a new item</th><th className="num">Observed</th><th className="num">By stage</th><th className="num">By stage and round</th></tr></thead>
          <tbody>
            {row('Ends approved', ob.decided ? pct(ob.approved / ob.decided, 1) : '-', (f) => <>{pct(f.outcome.new.approved.mean, 1)} <span className="faint">{range(f.outcome.new.approved)}</span></>)}
            {row('Rounds of review', num(ob.rounds, 2), (f) => <>{num(f.rounds.new.mean, 2)} <span className="faint">{range(f.rounds.new, 'n')}</span></>)}
            {row('Business days to a decision', num(ob.days), (f) => <>{num(f.days.new.mean)} <span className="faint">{range(f.days.new, 'days')}</span></>)}
          </tbody>
        </table>
      </div>
      <p className="small faint">Every count on this page is the audit log replayed, the same replay the pipeline view draws; a test checks that it puts every item in the status it has now.</p>
    </Panel>
  );
}

// ---------------------------------------------------------------- Other probability in the app

function Elsewhere() {
  const { s } = useStore();
  const rules = rulePerformance(s, currentRef()).filter((r) => r.ci && r.dismissalRate !== undefined).sort((a, b) => b.dismissed - a.dismissed);
  const ex = rules[0];
  const r = s.settings.spotCheckRate;
  const matched = s.items.filter((it) => it.decisions.some((d) => d.basis === 'template_match'));
  const picked = matched.filter((it) => it.spotCheck).length;
  const [a, b] = binomialRange(matched.length, r);
  const uses = new Map<string, number>();
  for (const it of matched) for (const d of it.decisions) if (d.basis === 'template_match' && d.templateId) uses.set(d.templateId, (uses.get(d.templateId) ?? 0) + 1);
  const needed = r > 0 && r < 1 ? Math.ceil(Math.log(0.05) / Math.log(1 - r)) : undefined;
  const J = JUDGMENT_DEFAULTS;
  return (
    <Panel title="Other probability in the app">
      <div className="elsewhere">
        <section>
          <h3>Rates: the Wilson score interval</h3>
          <p>For <i>k</i> of <i>n</i>, with <M><i>p̂</i> = <i>k</i>/<i>n</i></M> and <M><i>z</i> = 1.96</M>:</p>
          <M block>
            <span className="frac">
              <span><i>p̂</i> + <i>z</i><sup>2</sup>/2<i>n</i> ± <i>z</i>√(<i>p̂</i>(1 − <i>p̂</i>)/<i>n</i> + <i>z</i><sup>2</sup>/4<i>n</i><sup>2</sup>)</span>
              <span>1 + <i>z</i><sup>2</sup>/<i>n</i></span>
            </span>
          </M>
          <p>It stays inside 0 to 100% and behaves at small <i>n</i>, where the textbook <M><i>p̂</i> ± <i>z</i>√(<i>p̂</i>(1 − <i>p̂</i>)/<i>n</i>)</M> doesn't.
            The dashboard uses it for each rule's dismissal rate{ex && <>; for example {ex.id} was dismissed {ex.dismissed} of {ex.confirmed + ex.dismissed} times, <b>{pct(ex.dismissalRate)}</b> <span className="faint">(95% interval {pct(ex.ci![0])} to {pct(ex.ci![1])})</span></>}.
            The team history next to a judgment call uses it too. That one is shown on the item on purpose: it is a consistency aid about wording, not a forecast for the item.</p>
        </section>
        <section>
          <h3>Spot checks: a binomial sample</h3>
          <p>Each exact template match is picked for a spot check with probability <M><i>r</i> = {pct(r)}</M>, decided by a hash of its ID, so the pick can't depend on what the item says.
            Picks among <i>n</i> matches are Binomial(<i>n</i>, <i>r</i>): here {picked} of {matched.length}, against an expected {num(matched.length * r)} and a 95% range of {a} to {b}.</p>
          <p>A template used <i>m</i> times goes unchecked with probability <M>(1 − <i>r</i>)<sup><i>m</i></sup></M>{needed && <>, so it takes {needed} uses for a 95% chance of at least one check</>}.</p>
          {uses.size > 0 && (
            <div className="table"><table>
              <thead><tr><th>Template</th><th className="num">Uses</th><th className="num">Chance none was checked</th></tr></thead>
              <tbody>{[...uses].sort((x, y) => y[1] - x[1]).map(([id, m]) => <tr key={id}><td className="mono">{id}</td><td className="num">{m}</td><td className="num">{prob((1 - r) ** m)}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>
        <section>
          <h3>The historical audit: logistic regression</h3>
          <p>The command-line audit of past decisions (not this app) asks whether a judgment-call decision fits the team's own pattern:</p>
          <M block>logit P(<T>approved</T> | <i>x</i>) = <i>w</i><sub>0</sub> + Σ<sub><i>k</i></sub> <i>w</i><sub><i>k</i></sub> <i>x</i><sub><i>k</i></sub></M>
          <p><i>x</i> marks the judgment features present, the product, offer type, channel and policy period.
            The weights maximize the log-likelihood less <M>(<i>λ</i>/2) Σ<sub><i>k</i>≥1</sub> <i>w</i><sub><i>k</i></sub><sup>2</sup></M> with <M><i>λ</i> = {J.l2}</M>, by Newton's method.
            Each decision is scored by a model fitted without it ({J.folds}-fold, out of fold), and flagged only when the decision had probability below <M><i>α</i> = {J.alpha}</M> and there are at least {J.minSupport} comparable cases.
            Hard rules never go through the model. See <span className="mono">docs/AUDIT.md</span>.</p>
        </section>
      </div>
    </Panel>
  );
}

function Limits() {
  return (
    <Panel title="Limits">
      <ul className="stack" style={{ gap: 6 }}>
        <li><b>Markov.</b> The stage model forgets an item's history; the check above shows where that costs accuracy, and the round model is the fix for the one that matters here.</li>
        <li><b>Stationary.</b> It assumes the chances didn't change within the period. A shorter period follows change faster and has wider intervals.</li>
        <li><b>Exponential stays.</b> Used only to count open stays when estimating the mean time in a state; the expected time <M><i>t</i> = <i>N τ</i></M> needs only the means.</li>
        <li><b>Pooled.</b> Chances are for the items in view, mixed across products, channels and reviewers.</li>
        <li><b>Synthetic.</b> In this demo the moves come from simulated people run through the real workflow; the method is the point, not the numbers.</li>
        <li><b>Descriptive.</b> It says how the pipeline has behaved. It isn't used to route, approve or rank anything.</li>
      </ul>
    </Panel>
  );
}

