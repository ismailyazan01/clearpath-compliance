import { switchUser, useStore } from '../store';
import { href } from '../router';
import { Avatar, Panel } from '../components/ui';
import { Icon } from '../components/icons';

const PERSONAS: { id: string; go: string; what: string }[] = [
  { id: 'u-jortiz', go: '/new', what: 'Submits an ad and sees the pre-check catch problems while typing, or attaches a PDF or web page and its text is read in. One of her items is waiting on her fixes.' },
  { id: 'u-pshah', go: '/queue', what: 'Works the queue. Findings arrive with the quoted text; she confirms or dismisses them with a reason, then decides.' },
  { id: 'u-mchen', go: '/dashboard', what: 'Co-signs risky approvals, watches turnaround and rule performance, and checks the impact of a rate change.' },
  { id: 'u-klee', go: '/mine', what: 'Submits for affiliate partners, tracks their items and uses approved templates for the long tail.' },
  { id: 'u-clane', go: '/templates', what: 'A template-only partner. An exact match to an approved template is approved at once, and some are spot-checked.' },
  { id: 'u-arivera', go: '/queue', what: 'Answers questions compliance escalates to legal, with a recorded decision.' },
];

export function Start() {
  const { s } = useStore();
  const enter = (id: string, path: string) => { switchUser(id); window.location.hash = href(path); };
  return (
    <div className="stack sections" style={{ maxWidth: 1040 }}>
      <div className="stack" style={{ maxWidth: 820 }}>
        <span className="row" style={{ gap: 10 }}><span className="logo big" aria-hidden><Icon.Logo size={18} /></span><span className="muted" style={{ fontWeight: 600 }}>ClearPath Review</span></span>
        <h1 style={{ fontSize: 32, lineHeight: '40px' }}>Marketing compliance review in one place</h1>
        <p className="muted" style={{ fontSize: 16, lineHeight: '24px' }}>
          ClearPath Review replaces the spreadsheet tracker and the email threads.
          Requesters get the pre-check compliance uses, while they write.
          Reviewers get each item with the findings already quoted, a checklist, and only what changed since the last round.
          Every approval records who approved which version, under which rules.
        </p>
      </div>

      <section className="stack">
        <h2>Pick a person to act as</h2>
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
        <p className="small faint">Switch at any time with the person menu at the top right. In production this is single sign-on with roles, and affiliate partners see only their own items.</p>
      </section>

      <Panel title="How it decides">
        <ul className="stack" style={{ gap: 8 }}>
          <li><b>Deterministic checks, no AI in the decision.</b> Every finding comes from a rule in the versioned checklist and quotes the exact text. The same input gives the same result.</li>
          <li><b>Only a person approves.</b> The pre-check can only add findings. A clean pre-check means "no automated findings", never "compliant". The one exception is an exact match to a template a named person approved, and those are spot-checked.</li>
          <li><b>Missing information never passes.</b> A rule that can't be evaluated becomes "needs a person".</li>
          <li><b>Files are read, not guessed at.</b> A PDF's text layer and a web page's markup are read the same way every time, with no OCR or AI. A scanned page or a hidden passage goes to a person, and any change from the text as read is shown to the reviewer.</li>
          <li><b>Blocking and advisory are kept apart.</b> Only hard checklist rules block. Judgment calls are advisory and show how the team decided similar wording before. Each rule's dismissal rate is tracked, so noisy rules get fixed.</li>
          <li><b>Dismissing a blocking finding takes a reason, a note and a second approver.</b> That is the pattern the historical audit flagged.</li>
          <li><b>Dates follow the company clock.</b> "Today", due dates and the rules in effect are counted in the company's time zone, wherever the reviewer sits.</li>
          <li><b>The pipeline is the audit log.</b> Every stage count and every flow on the pipeline view is replayed from the append-only log, so the picture can't drift from the record.</li>
          <li><b>No data leaves.</b> The checks run locally. In this demo everything runs in your browser.</li>
        </ul>
        <p className="small faint">The same rules engine runs the counsel-directed audit of past decisions, the command-line tool in this repository. The tracker export here uses the old spreadsheet's columns, so the audit can read new records too.</p>
      </Panel>
    </div>
  );
}
