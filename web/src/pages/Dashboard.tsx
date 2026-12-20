import { useState } from 'react';
import { backlogByAge, changeReasons, kpis, missedByAutomation, partnerStats, reviewerStats, rulePerformance, weekly } from '../../../src/review/metrics.js';
import { DISMISS_REASONS, type DismissReason } from '../../../src/review/model.js';
import { currentRef, useStore } from '../store';
import { href } from '../router';
import { fmtDate, num, pct, todayIso } from '../lib/format';
import { ColumnChart, HBars, Meter } from '../components/charts';
import { Notice, Tile } from '../components/ui';

export function Dashboard() {
  const { s } = useStore();
  const [weeks, setWeeks] = useState(8);
  const today = todayIso();
  const ref = currentRef();
  const k = kpis(s, today, weeks * 7);
  const w = weekly(s, today, weeks);
  const b = s.baseline;
  const rules = rulePerformance(s, ref).filter((r) => r.fired > 0).sort((a, b2) => Number(b2.needsTuning) - Number(a.needsTuning) || b2.fired - a.fired);
  const missed = missedByAutomation(s, ref);
  const reasons = changeReasons(s, ref).slice(0, 8);
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div><h1>Compliance dashboard</h1><p className="muted">Throughput, turnaround and rework, plus how well each automated rule is working.</p></div>
        <div className="segs" role="group" aria-label="Time range">
          {[4, 8].map((n) => <button key={n} className={`seg${weeks === n ? ' on' : ''}`} onClick={() => setWeeks(n)}>Last {n} weeks</button>)}
        </div>
      </div>
      <Notice tone="warning"><b>Simulated activity.</b> These numbers come from about nine weeks of synthetic requesters and reviewers run through the real workflow. They show what the dashboard measures, not results. {b && <>The Excel-era figures come from the imported historical tracker, which is also synthetic.</>}</Notice>

      <div className="grid tiles">
        <Tile label="Decisions" value={k.decided} sub={`${k.reviewed} reviewed · ${k.autoApproved} exact template matches`} />
        <Tile label="Median time to decision" value={<>{num(k.medianBusinessDaysToDecision)} <span className="small muted">business days</span></>} sub={b ? `Excel era: ${num(b.medianBusinessDaysToDecision)}` : undefined} />
        <Tile label="Rounds per reviewed item" value={num(k.meanRounds, 2)} sub={b ? `Excel era: ${num(b.meanRounds, 2)}` : undefined} />
        <Tile label="Approved on the first round" value={pct(k.firstPassApprovalRate)} sub={b ? `Excel era: ${pct(b.firstPassApprovalRate)}` : undefined} />
        <Tile label="Issues fixed before submitting" value={k.fixedBeforeSubmit} sub={`${k.blockingAtSubmit} blocking findings still reached compliance`} />
        <Tile label="Rounds decided within SLA" value={pct(k.slaMetRate)} sub={`${s.settings.slaBusinessDaysPerRound} business days per round`} />
        <Tile label="Open now" value={k.open} sub={k.overdue ? <span className="tone-critical">{k.overdue} overdue</span> : 'none overdue'} />
      </div>

      <div className="grid two">
        <div className="card pad">
          <ColumnChart title="Decisions per week" tableHead={['Week of', 'Decisions', 'Submitted', 'Median business days']}
            data={w.map((x) => ({
              label: fmtDate(x.week), value: x.decided,
              tip: <><b>{x.decided}</b> decisions<br />week of {fmtDate(x.week)} · {x.submitted} submitted · median {num(x.medianBusinessDays)} business days</>,
              row: [fmtDate(x.week), x.decided, x.submitted, num(x.medianBusinessDays)],
            }))} />
        </div>
        <div className="card pad stack">
          <h3>Open items by age</h3>
          <HBars rows={backlogByAge(s, today).map((x) => ({ key: x.label, label: x.label, value: x.n }))} />
          <hr className="soft" />
          <h3>Top reasons for change requests</h3>
          <HBars rows={reasons.map((r) => ({ key: r.id, label: <span title={r.id}>{r.title}</span>, value: r.n }))} />
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h2>Rule performance</h2><span className="small muted">Alert-fatigue control: a blocking rule reviewers often dismiss gets narrowed, rewritten or downgraded.</span></div>
        <div className="tablewrap">
          <table className="t">
            <thead><tr><th>Rule</th><th>Type</th><th className="right">Fired</th><th className="right">Fixed before submit</th><th className="right">Confirmed</th><th className="right">Dismissed</th><th>Dismissal rate</th><th>Top dismissal reason</th><th>Status</th></tr></thead>
            <tbody>
              {rules.map((r) => {
                const top = Object.entries(r.byReason).sort((a, b2) => (b2[1] ?? 0) - (a[1] ?? 0))[0];
                return (
                  <tr key={r.id}>
                    <td><b>{r.id}</b> <span className="small muted">{r.title}</span></td>
                    <td><span className={`kind ${r.kind}`}>{r.kind === 'blocking' ? 'Blocking' : 'Judgment'}</span></td>
                    <td className="right num">{r.fired}</td>
                    <td className="right num">{r.kind === 'blocking' ? r.fixedBeforeSubmit : '-'}</td>
                    <td className="right num">{r.confirmed}</td>
                    <td className="right num">{r.dismissed}</td>
                    <td style={{ minWidth: 150 }}>{r.dismissalRate !== undefined ? <div className="row"><div className="grow"><Meter value={r.dismissalRate} tone={r.needsTuning ? 'critical' : undefined} /></div><span className="small num" title={r.ci ? `95% CI ${pct(r.ci[0])}-${pct(r.ci[1])}` : ''}>{pct(r.dismissalRate)}</span></div> : <span className="faint small">-</span>}</td>
                    <td className="small">{top ? `${DISMISS_REASONS[top[0] as DismissReason]} (${top[1]})` : '-'}</td>
                    <td>{r.needsTuning ? <span className="pill critical">! Review this rule</span> : r.mostlyAccepted ? <span className="pill warning" title="Reviewers accept this wording most of the time">Mostly accepted</span> : <span className="pill good">✓ OK</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid halves">
        <div className="card pad stack">
          <h2>Missed by automation → suggested rules</h2>
          <p className="small muted">Findings reviewers had to add by hand. Each one is a candidate for a new pattern, intake field or checklist item. These are proposals: a lead decides any rule change, which is back-tested before it goes live.</p>
          {missed.length === 0 && <div className="small muted">Nothing yet.</div>}
          {missed.map((g) => (
            <div key={g.reasonId} className="finding added">
              <div className="row between"><b>{g.title}</b><span className="pill blue">{g.n}×</span></div>
              {g.examples.map((e, i) => <div key={i} className="small"><a href={href(`/item/${e.itemId}`)}>{e.itemId}</a> {e.quote ? <>“{e.quote}”: </> : ''}{e.note}</div>)}
              <div className="fix" style={{ marginTop: 4 }}>{g.suggestion}</div>
            </div>
          ))}
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><h2>Reviewer workload</h2><span className="small muted">last 4 weeks</span></div>
            <table className="t"><thead><tr><th>Reviewer</th><th className="right">Open</th><th className="right">Overdue</th><th className="right">Decisions</th><th className="right">Change requests</th></tr></thead>
              <tbody>{reviewerStats(s, today).map((r) => <tr key={r.id}><td>{r.name} <span className="small faint">{r.role === 'lead' ? 'lead' : ''}</span></td><td className="right num">{r.open}</td><td className={`right num${r.overdue ? ' tone-critical' : ''}`}>{r.overdue}</td><td className="right num">{r.decisions}</td><td className="right num">{r.changesRequested}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="card">
            <div className="card-head"><h2>Affiliate partners</h2></div>
            <table className="t"><thead><tr><th>Partner</th><th>Tier</th><th className="right">Items</th><th className="right">From templates</th><th className="right">Blocking per item</th><th className="right">First-round approval</th></tr></thead>
              <tbody>{partnerStats(s).map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.tier === 3 ? '3 (templates only)' : p.tier}</td><td className="right num">{p.submissions}</td><td className="right num">{p.viaTemplate}</td><td className="right num">{num(p.blockingPerSubmission, 2)}</td><td className="right num">{pct(p.firstPassApprovalRate)}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
