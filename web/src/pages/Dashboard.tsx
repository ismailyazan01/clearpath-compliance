import { useMemo, useState, type ReactNode } from 'react';
import { backlogByAge, changeReasons, kpis, missedByAutomation, partnerStats, reviewerStats, rulePerformance, weekly } from '../../../src/review/metrics.js';
import { DISMISS_REASONS, type DismissReason } from '../../../src/review/model.js';
import { IN_REVIEW, STAGE_LABEL, stagesByWeek } from '../../../src/review/pipeline.js';
import { addCalendarDays } from '../../../src/review/time.js';
import { currentRef, useStore } from '../store';
import { href } from '../router';
import { fmtDate, num, pct, todayIso } from '../lib/format';
import { ColumnChart, StackedColumns, type Series } from '../components/charts';
import { StageStrip, useTransitions } from '../components/Pipeline';
import { FixedTable } from '../components/Table';
import { Lozenge, Note, PageHead, Panel, Person, Seg, Stat } from '../components/ui';
import { ReviewerConsistencyPanel } from '../components/ReviewerConsistency';

/** Ranked bars: one per row, one hue, the count at the end. */
function Bars({ rows, label }: { rows: { key: string; label: ReactNode; n: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="bars" role="table" aria-label={label}>
      {rows.map((r) => (
        <div key={r.key} className="bar-row" role="row">
          <span role="cell" className="bar-label">{r.label}</span>
          <span className="track" aria-hidden><span className="fill" style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span role="cell" className="num">{r.n}</span>
        </div>
      ))}
    </div>
  );
}

// Validated categorical slots 1 to 5 in fixed order (light surface). Four sit below 3:1 contrast,
// so the chart always has a legend, a hover readout and a table view.
const STAGE_SERIES: Series[] = [
  { key: 'queue', label: STAGE_LABEL.queue, color: '#257de0' },
  { key: 'review', label: STAGE_LABEL.review, color: '#f47230' },
  { key: 'escalated', label: STAGE_LABEL.escalated, color: '#00b894' },
  { key: 'second', label: STAGE_LABEL.second, color: '#f2a600' },
  { key: 'changes', label: STAGE_LABEL.changes, color: '#ee7fac' },
];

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
  const excel = (x: string) => (b ? `Excel era ${x}` : undefined);
  const all = useTransitions(s);
  const byWeek = useMemo(() => stagesByWeek(s, today, new Date().toISOString(), weeks, all), [s, today, weeks, all]);
  return (
    <div className="stack loose">
      <PageHead title="Compliance dashboard" lede="Throughput, turnaround and rework, where work sits now, and how well each automated rule is working.">
        <Seg label="Time range" value={weeks} onChange={setWeeks} options={[[4, 'Last 4 weeks'], [8, 'Last 8 weeks']]} />
      </PageHead>
      <Note tone="warn">Simulated activity. These numbers come from about nine weeks of synthetic requesters and reviewers run through the real workflow. They show what the dashboard measures, not results.{b && (s.history && !s.history.synthetic
        ? <> The Excel-era figures come from the history imported on {fmtDate(s.history.importedAt, { year: true })} ({s.history.records.toLocaleString()} <a href={href('/history')}>past decisions</a>).</>
        : <> The Excel-era figures come from the imported historical tracker (<a href={href('/history')}>past decisions</a>), which is also synthetic.</>)}</Note>

      <div className="stats">
        <Stat label="Decisions" value={k.decided} sub={`${k.reviewed} reviewed, ${k.autoApproved} template matches`} />
        <Stat label="Median time to decision" value={num(k.medianBusinessDaysToDecision)} unit="business days" sub={excel(num(b?.medianBusinessDaysToDecision))} />
        <Stat label="Rounds per reviewed item" value={num(k.meanRounds, 2)} sub={excel(num(b?.meanRounds, 2))} />
        <Stat label="Approved on the first round" value={pct(k.firstPassApprovalRate)} sub={excel(pct(b?.firstPassApprovalRate))} />
        <Stat label="Fixed before submitting" value={k.fixedBeforeSubmit} sub={`${k.blockingAtSubmit} blocking findings still reached compliance`} />
        <Stat label="Rounds decided within SLA" value={pct(k.slaMetRate)} sub={`${s.settings.slaBusinessDaysPerRound} business days per round`} />
        <Stat label="Open now" value={k.open} sub={k.overdue ? <span className="bad">{k.overdue} overdue</span> : 'None overdue'} />
      </div>

      <Panel title="Pipeline now" end={<a href={href('/pipeline')}>Open the live pipeline</a>}>
        <StageStrip items={s.items} stages={['queue', 'review', 'escalated', 'second', 'changes', 'approved', 'live']} />
      </Panel>

      <div className="halves">
        <ColumnChart title="Decisions per week" sub="This week in blue" tableHead={['Week of', 'Decisions', 'Submitted', 'Median business days']}
          data={w.map((x) => ({
            label: fmtDate(x.week), value: x.decided,
            tip: `${x.decided} decisions, ${x.submitted} submitted, median ${num(x.medianBusinessDays)} business days`,
            row: [fmtDate(x.week), x.decided, x.submitted, num(x.medianBusinessDays)],
          }))} />
        <StackedColumns title="Open work by stage" sub="At the end of each week" series={STAGE_SERIES}
          data={byWeek.map((x) => ({ label: fmtDate(addCalendarDays(x.week, 6)), values: Object.fromEntries(IN_REVIEW.map((st) => [st, x.counts[st]])) }))} />
      </div>

      <div className="halves">
        <Panel title="Open items by age"><Bars label="Open items by age" rows={backlogByAge(s, today).map((x) => ({ key: x.label, label: x.label, n: x.n }))} /></Panel>
        <Panel title="Why changes are requested"><Bars label="Why changes are requested" rows={reasons.map((r) => ({ key: r.id, label: r.title, n: r.n }))} /></Panel>
      </div>

      <Panel title="Rule performance">
        <p className="muted" style={{ marginTop: -8 }}>A blocking rule that reviewers often dismiss gets narrowed, rewritten or downgraded, so it doesn't train people to ignore it.</p>
        <FixedTable widths={[undefined, 84, 60, 84, 88, 88, 124, 176, 130]} flexMin={256}>
            <thead><tr><th>Rule</th><th>Type</th><th className="num">Fired</th><th className="num">Fixed before submit</th><th className="num">Confirmed</th><th className="num">Dismissed</th><th>Dismissal rate</th><th>Top dismissal reason</th><th>Status</th></tr></thead>
            <tbody>
              {rules.map((r) => {
                const top = Object.entries(r.byReason).sort((a, b2) => (b2[1] ?? 0) - (a[1] ?? 0))[0];
                return (
                  <tr key={r.id}>
                    <td><span className="item-id">{r.id}</span>{r.title}</td>
                    <td className="muted">{r.kind === 'blocking' ? 'Blocking' : 'Judgment'}</td>
                    <td className="num">{r.fired}</td>
                    <td className="num">{r.kind === 'blocking' ? r.fixedBeforeSubmit : <span className="faint">-</span>}</td>
                    <td className="num">{r.confirmed}</td>
                    <td className="num">{r.dismissed}</td>
                    <td className="nowrap" title={r.ci ? `95% interval ${pct(r.ci[0])} to ${pct(r.ci[1])}` : undefined}>
                      {r.dismissalRate !== undefined ? <><span className={`meter${r.needsTuning ? ' bad' : ''}`}><span style={{ width: `${r.dismissalRate * 100}%` }} /></span>{pct(r.dismissalRate)}</> : <span className="faint">-</span>}
                    </td>
                    <td className="muted">{top ? `${DISMISS_REASONS[top[0] as DismissReason]} (${top[1]})` : '-'}</td>
                    <td>{r.needsTuning ? <Lozenge tone="removed">Review rule</Lozenge> : r.mostlyAccepted ? <Lozenge tone="moved" title="Reviewers accept this wording most of the time">Mostly accepted</Lozenge> : <Lozenge tone="success">OK</Lozenge>}</td>
                  </tr>
                );
              })}
            </tbody>
        </FixedTable>
      </Panel>

      <ReviewerConsistencyPanel s={s} ref={ref} today={today} />

      <div className="halves">
        <Panel title="Missed by automation">
          <p className="muted" style={{ marginTop: -8 }}>Findings reviewers had to add by hand. Each is a candidate for a new pattern, intake field or checklist item. These are proposals: a lead decides any rule change, and it is back-tested before it goes live.</p>
          {missed.length === 0 && <p className="empty">Nothing yet</p>}
          <div className="stack">
            {missed.map((g) => (
              <div key={g.reasonId} className="finding added">
                <div className="title">{g.title}<span className="count">{g.n} times</span></div>
                <ul className="plain-list">{g.examples.map((e, i) => <li key={i}><a className="mono" href={href(`/item/${e.itemId}`)}>{e.itemId}</a> {e.quote ? <q>{e.quote}</q> : ''} <span className="muted">{e.note}</span></li>)}</ul>
                <div>Suggested: {g.suggestion}</div>
              </div>
            ))}
          </div>
        </Panel>
        <div className="stack loose">
          <Panel title="Reviewer workload" end={<span className="muted">Last 4 weeks</span>}>
            <div className="table"><table><thead><tr><th>Reviewer</th><th className="num">Open</th><th className="num">Overdue</th><th className="num">Decisions</th><th className="num">Change requests</th></tr></thead>
              <tbody>{reviewerStats(s, today).map((r) => <tr key={r.id}><td><Person user={r} />{r.role === 'lead' && <span className="count">lead</span>}</td><td className="num">{r.open}</td><td className={`num${r.overdue ? ' bad' : ''}`}>{r.overdue}</td><td className="num">{r.decisions}</td><td className="num">{r.changesRequested}</td></tr>)}</tbody>
            </table></div>
          </Panel>
          <Panel title="Affiliate partners">
            <div className="table"><table><thead><tr><th>Partner</th><th>Tier</th><th className="num">Items</th><th className="num">From templates</th><th className="num">Blocking per item</th><th className="num">First-round approval</th></tr></thead>
              <tbody>{partnerStats(s).map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.tier === 3 ? '3, templates only' : p.tier}</td><td className="num">{p.submissions}</td><td className="num">{p.viaTemplate}</td><td className="num">{num(p.blockingPerSubmission, 2)}</td><td className="num">{pct(p.firstPassApprovalRate)}</td></tr>)}</tbody>
            </table></div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
