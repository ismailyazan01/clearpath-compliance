// The start page ("How it works"): what the product does, shown rather than listed, with the demo's
// own live numbers and a way in as each kind of person.
import type { ReactNode } from 'react';
import { kpis, weekly } from '../../../src/review/metrics.js';
import { switchUser, useStore } from '../store';
import { href } from '../router';
import { fmtDate, num, pct, todayIso } from '../lib/format';
import { Avatar, Note, Stat } from '../components/ui';
import { Icon } from '../components/icons';
import { ColumnChart } from '../components/charts';
import { StageStrip } from '../components/Pipeline';

const PERSONAS: { id: string; go: string; what: string }[] = [
  { id: 'u-jortiz', go: '/new', what: 'Submits an ad and watches the pre-check catch problems while she types, or attaches a PDF or web page and its text is read in. One of her items is waiting on her fixes.' },
  { id: 'u-pshah', go: '/queue', what: 'Works the queue. Findings arrive quoted; she confirms or dismisses each with a reason, sees how similar wording was decided before, then decides.' },
  { id: 'u-mchen', go: '/dashboard', what: 'Co-signs risky approvals, watches turnaround, rule performance and reviewer consistency, imports past decisions and previews a rate change.' },
  { id: 'u-klee', go: '/mine', what: 'Submits for affiliate partners, tracks their items and uses approved templates for the long tail.' },
  { id: 'u-clane', go: '/templates', what: 'A template-only partner. An exact match to an approved template is approved at once, and some are spot-checked.' },
  { id: 'u-arivera', go: '/queue', what: 'Answers questions compliance escalates to legal, with a recorded decision. Can read past decisions.' },
];

const STEPS: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <Icon.Plus />, title: 'Write or attach', text: 'Type the ad, or attach a PDF or saved web page and its text is read in.' },
  { icon: <Icon.Check />, title: 'Pre-check as you type', text: 'Blocking findings quote the text and the rule, with approved wording to insert.' },
  { icon: <Icon.Board />, title: 'Routed to a lane', text: 'Fast, standard or needs attention. Auto-assigned by product and load, with a due date.' },
  { icon: <Icon.Comment />, title: 'Reviewed', text: 'Each finding confirmed or dismissed with a reason, a human checklist, comments on exact words.' },
  { icon: <Icon.Shield />, title: 'Decided', text: 'The approval records the version, rules, content hash, conditions and expiry.' },
  { icon: <Icon.Pulse />, title: 'Live and watched', text: 'Live registry, expiry dates, rate-change impact, an evidence pack per item.' },
];

const FEATURES: { icon: ReactNode; title: string; text: string; as: string; go: string }[] = [
  { icon: <Icon.Check />, title: 'Pre-check while writing', text: 'The rules compliance uses, run on every keystroke. Fix before you submit.', as: 'u-jortiz', go: '/new' },
  { icon: <Icon.Doc size={16} />, title: 'Text read from files', text: 'PDF text layers and saved web pages, read the same way every time. Scans and hidden text go to a person.', as: 'u-jortiz', go: '/new' },
  { icon: <Icon.Board />, title: 'Lanes, SLAs and the queue', text: 'Risk decides the lane; due dates decide the order. Launch dates at risk are flagged.', as: 'u-pshah', go: '/queue' },
  { icon: <Icon.Comment />, title: 'Comments on exact words', text: 'Select words in the ad to comment on them. Each version shows a word diff.', as: 'u-pshah', go: '/queue' },
  { icon: <Icon.Book />, title: 'Past decisions', text: 'The Excel-era tracker and emails, searchable. Every finding links to how the same point was decided before.', as: 'u-pshah', go: '/history' },
  { icon: <Icon.Pipeline />, title: 'Live pipeline', text: 'Every stage and move, replayed from the audit log and updated as people act.', as: 'u-mchen', go: '/pipeline' },
  { icon: <Icon.Model />, title: 'Probability model', text: 'The chance of each next move, where items end up and how long it takes, with intervals.', as: 'u-mchen', go: '/pipeline/model' },
  { icon: <Icon.Chart />, title: 'Dashboard', text: 'Throughput, rounds, SLA, rules reviewers keep dismissing, and any reviewer who decides differently.', as: 'u-mchen', go: '/dashboard' },
  { icon: <Icon.Pulse />, title: 'Rate-change impact', text: 'Before new rates are published, every approved ad and template they make out of date.', as: 'u-mchen', go: '/rules' },
  { icon: <Icon.Copy />, title: 'Templates for partners', text: 'An exact copy of an approved template is approved at once; 10% are spot-checked.', as: 'u-clane', go: '/templates' },
  { icon: <Icon.Shield />, title: 'Legal escalations', text: 'A question, a due date and a recorded answer. Approval waits until legal answers.', as: 'u-arivera', go: '/queue' },
  { icon: <Icon.List />, title: 'Audit log and evidence', text: 'Every action in an append-only log, an evidence pack per item, and a tracker export.', as: 'u-mchen', go: '/audit' },
];

const PRINCIPLES: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <Icon.Check />, title: 'Rules decide findings, not AI', text: 'Every finding comes from a rule in the versioned checklist and quotes the exact text. The same input gives the same result.' },
  { icon: <Icon.Shield />, title: 'Only a person approves', text: 'A clean pre-check means "no automated findings", never "compliant". The one exception, an exact template match, is spot-checked.' },
  { icon: <Icon.Warning />, title: 'Missing information never passes', text: 'A rule that can\'t be evaluated, a scanned page or a hidden passage becomes "needs a person".' },
  { icon: <Icon.Info />, title: 'Blocking and advisory apart', text: 'Only hard rules block. Judgment calls are advisory, capped on screen, with the team\'s history beside them.' },
  { icon: <Icon.Comment />, title: 'Dismissing takes a reason', text: 'A dismissed blocking finding needs a reason, a note and a lead\'s second approval: the pattern the historical audit flagged.' },
  { icon: <Icon.Chart />, title: 'Measured, so noise gets fixed', text: 'Each rule\'s dismissal rate and each reviewer\'s acceptance rate are tracked against the team, with intervals.' },
  { icon: <Icon.Book />, title: 'History as recorded', text: 'Past decisions are shown as they were made. Re-checking them is the counsel-directed audit\'s job, and its results stay privileged.' },
  { icon: <Icon.Pipeline />, title: 'The pipeline is the audit log', text: 'Every count and flow is replayed from the append-only log. The probability model only describes; nothing in a decision reads it.' },
  { icon: <Icon.Search />, title: 'No data leaves', text: 'No cloud model. In this demo everything runs in your browser; in production, inside ClearPath.' },
];

export function Start() {
  const { s } = useStore();
  const enter = (id: string, path: string) => { switchUser(id); window.location.hash = href(path); };
  const today = todayIso();
  const k = kpis(s, today, 56);
  const w = weekly(s, today, 8);
  const seen = k.fixedBeforeSubmit + k.blockingAtSubmit;
  const fixedShare = seen ? k.fixedBeforeSubmit / seen : 0;
  const name = (id: string) => s.users.find((u) => u.id === id)?.name.split(' ')[0] ?? '';

  return (
    <div className="stack sections start" style={{ maxWidth: 1120 }}>
      <section className="start-hero">
        <div className="stack" style={{ gap: 16 }}>
          <span className="row" style={{ gap: 10 }}><span className="logo big" aria-hidden><Icon.Logo size={18} /></span><span className="muted" style={{ fontWeight: 600 }}>ClearPath Review</span></span>
          <h1>Marketing compliance review in one place</h1>
          <p className="lede">
            ClearPath Review replaces the spreadsheet tracker and the email threads. Requesters get the
            pre-check compliance uses while they write, or from the PDF they attach. Reviewers get each item
            with the findings already quoted, how the same point was decided before, and only what changed since
            the last round. Every approval records who approved which version, under which rules.
          </p>
          <div className="row">
            <button className="primary" onClick={() => enter('u-jortiz', '/new')}>Submit an ad as {name('u-jortiz')}</button>
            <button onClick={() => enter('u-pshah', '/queue')}>Review as {name('u-pshah')}</button>
            <button onClick={() => enter('u-mchen', '/dashboard')}>Lead as {name('u-mchen')}</button>
          </div>
          <p className="small faint">A demo with synthetic data, saved only in this browser. ClearPath Financial and everyone in it are fictional.</p>
        </div>
        <PrecheckDemo />
      </section>

      <section className="stack">
        <div className="section-intro">
          <h2>The path of an item</h2>
          <p className="muted">Six steps, each one recorded. The two ways back are tracked too.</p>
        </div>
        <ol className="flow" aria-label="The path of an item">
          <span className="flow-track" aria-hidden><span className="flow-dot" /></span>
          {STEPS.map((st, i) => (
            <li key={st.title} className="flow-step" style={{ animationDelay: `${i * 2}s` }}>
              <span className="flow-num" aria-hidden>{st.icon}</span>
              <b>{i + 1}. {st.title}</b>
              <span className="small muted">{st.text}</span>
            </li>
          ))}
        </ol>
        <div className="flow-branches">
          <span><Icon.ChevronLeft size={14} /><span><b>Changes requested:</b> back to the requester. The next version opens with a word diff, and dismissals carry over where the text is unchanged.</span></span>
          <span><Icon.Arrow size={14} /><span><b>Escalated:</b> to legal or fair lending, with a question and a due date. Approval waits for the answer.</span></span>
        </div>
      </section>

      <section className="stack">
        <div className="section-intro">
          <h2>Right now in the demo</h2>
          <p className="muted">Live from this browser's data, and it changes as you act.</p>
        </div>
        <Note tone="warn">Simulated activity: about nine weeks of synthetic requesters and reviewers run through the real workflow. These numbers show what is measured, not results.</Note>
        <StageStrip items={s.items} stages={['queue', 'review', 'escalated', 'second', 'changes', 'approved', 'live']} />
        <div className="stats">
          <Stat label="Open items" value={k.open} sub={`${k.overdue} past their due date`} />
          <Stat label="Decisions, last 8 weeks" value={k.decided} sub={`${k.reviewed} reviewed, ${k.autoApproved} template matches`} />
          <Stat label="Median time to decision" value={num(k.medianBusinessDaysToDecision)} unit="business days" sub={`${num(k.meanRounds)} rounds on average`} />
          <Stat label="Approved in round 1" value={pct(k.firstPassApprovalRate)} sub="of reviewed items" />
        </div>
        <div className="halves">
          <ColumnChart title="Decisions per week" sub="This week in blue" tableHead={['Week of', 'Decisions', 'Submitted', 'Median business days']}
            data={w.map((x) => ({
              label: fmtDate(x.week), value: x.decided,
              tip: `${x.decided} decisions, ${x.submitted} submitted, median ${num(x.medianBusinessDays)} business days`,
              row: [fmtDate(x.week), x.decided, x.submitted, num(x.medianBusinessDays)],
            }))} />
          <section className="panel stack">
            <h3>Where blocking findings were caught</h3>
            <p className="small muted">Every blocking finding requesters saw in the last 8 weeks.</p>
            <div className="share" role="img" aria-label={`${k.fixedBeforeSubmit} fixed while drafting, ${k.blockingAtSubmit} reached compliance`}>
              <span className="share-a" style={{ width: `${fixedShare * 100}%` }} title={`${k.fixedBeforeSubmit} fixed while drafting`} />
              <span className="share-b" style={{ width: `${(1 - fixedShare) * 100}%` }} title={`${k.blockingAtSubmit} reached compliance`} />
            </div>
            <div className="share-legend">
              <span><i className="share-a" aria-hidden /><b>{k.fixedBeforeSubmit}</b> fixed by the requester while drafting ({pct(fixedShare)})</span>
              <span><i className="share-b" aria-hidden /><b>{k.blockingAtSubmit}</b> reached compliance, explained by the requester</span>
            </div>
            <p className="small faint">Each one fixed while drafting is a round of review that didn't happen. The dashboard has the rest: SLA, backlog, rule performance and reviewer consistency.</p>
            <div><a href={href('/dashboard')} onClick={(e) => { e.preventDefault(); enter('u-mchen', '/dashboard'); }}>Open the dashboard as {name('u-mchen')}</a></div>
          </section>
        </div>
      </section>

      <section className="stack">
        <div className="section-intro">
          <h2>What's in it</h2>
          <p className="muted">Each card opens the screen as the person who uses it.</p>
        </div>
        <div className="feature-grid">
          {FEATURES.map((f) => (
            <button key={f.title} className="feature" onClick={() => enter(f.as, f.go)}>
              <span className="feature-icon" aria-hidden>{f.icon}</span>
              <b>{f.title}</b>
              <span className="small muted">{f.text}</span>
              <span className="small feature-go">As {name(f.as)} <Icon.Arrow size={12} /></span>
            </button>
          ))}
        </div>
      </section>

      <section className="stack">
        <div className="section-intro">
          <h2>Pick a person to act as</h2>
          <p className="muted">Switch at any time with the person menu at the top right.</p>
        </div>
        <div className="personas">
          {PERSONAS.map((p) => {
            const u = s.users.find((x) => x.id === p.id)!;
            return (
              <div key={p.id} className="persona">
                <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                  <Avatar user={u} size={36} />
                  <div style={{ minWidth: 0 }}><div style={{ fontWeight: 600 }}>{u.name}</div><div className="small faint">{u.title}</div></div>
                </div>
                <p className="muted">{p.what}</p>
                <div><button className="primary" onClick={() => enter(p.id, p.go)}>Continue as {u.name.split(' ')[0]}</button></div>
              </div>
            );
          })}
        </div>
        <p className="small faint">In production this is single sign-on with roles, and affiliate partners see only their own items.</p>
      </section>

      <section className="stack">
        <div className="section-intro">
          <h2>How it decides</h2>
          <p className="muted">The constraints the product was built to, and where each shows up.</p>
        </div>
        <div className="principles">
          {PRINCIPLES.map((p) => (
            <div key={p.title} className="principle">
              <span className="feature-icon" aria-hidden>{p.icon}</span>
              <div><b>{p.title}</b><p className="small muted">{p.text}</p></div>
            </div>
          ))}
        </div>
        <p className="small faint">The same rules engine runs the counsel-directed audit of past decisions, the command-line tool in this repository. The tracker export here uses the old spreadsheet's columns, so the audit can read new records too.</p>
      </section>
    </div>
  );
}

/** A looping picture of the pre-check at work: findings appear on the ad, the requester fixes them. Decorative. */
function PrecheckDemo() {
  return (
    <figure className="hd" aria-label="Animation: the pre-check finds two problems in an ad, and the requester fixes both before submitting.">
      <div className="hd-window" aria-hidden>
        <div className="hd-bar"><i /><i /><i /><span>New submission · pre-check</span></div>
        <div className="hd-body">
          <div className="hd-copy">
            <span className="hd-scan" />
            <p>Consolidate your debt this spring.</p>
            <p>Rates as low as <mark className="hd-m1">8.99% APR</mark>.</p>
            <p className="hd-gone"><mark className="hd-m2">You're pre-approved!</mark></p>
            <p className="hd-insert">Fixed rates from 8.99% to 35.99% APR.</p>
            <p>Check your rate online.</p>
          </div>
          <div className="hd-findings">
            <div className="hd-f hd-f1"><span className="hd-tag">Blocking</span><span className="mono small">PL-01</span><span>Show the full APR range</span><span className="hd-btn">Insert approved text</span></div>
            <div className="hd-f hd-f2"><span className="hd-tag">Blocking</span><span className="mono small">PQ-01</span><span>No approval language on a prequalification offer</span></div>
            <div className="hd-ok"><Icon.Check size={14} /> No blocking findings: fast lane</div>
          </div>
        </div>
      </div>
      <figcaption className="small faint">The pre-check finds two problems as the ad is written; both are fixed before compliance sees it.</figcaption>
    </figure>
  );
}
