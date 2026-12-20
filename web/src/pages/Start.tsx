import { switchUser, useStore } from '../store';
import { href } from '../router';

const PERSONAS: { id: string; go: string; what: string }[] = [
  { id: 'u-jortiz', go: '/new', what: 'Submit an ad and watch the pre-check catch problems as you type. One of your items is waiting on your fixes.' },
  { id: 'u-pshah', go: '/queue', what: 'Work the queue: findings come pre-filled with quoted evidence; confirm, dismiss with a reason, approve.' },
  { id: 'u-mchen', go: '/dashboard', what: 'Throughput, turnaround, rule performance, second approvals, and the rate-change impact tool.' },
  { id: 'u-klee', go: '/mine', what: 'Submit for partners, track their items, and use approved templates for the long tail.' },
  { id: 'u-clane', go: '/templates', what: 'A template-only partner: exact matches to approved templates are approved instantly, with spot checks.' },
  { id: 'u-arivera', go: '/queue', what: 'Answer escalations from compliance with a recorded decision.' },
];

export function Start() {
  const { s } = useStore();
  const enter = (id: string, path: string) => { switchUser(id); window.location.hash = href(path); };
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="card hero">
        <h1>Marketing compliance review, without the spreadsheet and the inbox</h1>
        <p className="muted" style={{ maxWidth: 860, fontSize: 15 }}>
          ClearPath Review replaces the Excel tracker and email threads with one workspace. Requesters get
          an instant pre-check against the same rules compliance uses, before anything reaches a reviewer.
          Reviewers get each item with findings already quoted, a checklist, and only what changed since the last round.
          Every approval records who approved which version, under which rules.
        </p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" onClick={() => enter('u-jortiz', '/new')}>Try it as a marketer</button>
          <button onClick={() => enter('u-pshah', '/queue')}>Try it as a reviewer</button>
          <button onClick={() => enter('u-mchen', '/dashboard')}>Try it as the compliance lead</button>
        </div>
      </div>

      <div>
        <h2>Pick a person to act as</h2>
        <div className="grid thirds">
          {PERSONAS.map((p) => {
            const u = s.users.find((x) => x.id === p.id)!;
            return (
              <div key={p.id} className="card persona">
                <div className="name">{u.name}</div>
                <div className="small muted">{u.title}</div>
                <div className="grow">{p.what}</div>
                <div><button className="sm" onClick={() => enter(p.id, p.go)}>Continue as {u.name.split(' ')[0]} →</button></div>
              </div>
            );
          })}
        </div>
        <p className="small muted" style={{ marginTop: 8 }}>You can switch people at any time with “Acting as” in the header. In production, this is single sign-on with roles; affiliate partners see only their own items.</p>
      </div>

      <div className="grid halves">
        <div className="card pad">
          <h2>Where the time goes today, and what changes</h2>
          <table className="t">
            <thead><tr><th>Excel and email today</th><th>Here</th></tr></thead>
            <tbody>
              <tr><td>“What product is this? What's the landing page?”</td><td>Required intake fields by channel; can't submit without them</td></tr>
              <tr><td>Reviewer finds the missing APR range, again</td><td>Requester sees it while typing, with the fix and the approved wording to insert</td></tr>
              <tr><td>Rereading every version from the top</td><td>Word-level diff between versions; dismissed findings stay dismissed if the text didn't change</td></tr>
              <tr><td>Priority by whoever emails loudest</td><td>Lanes by risk, ordered by SLA due date, auto-assigned by product and load</td></tr>
              <tr><td>“Where is my ad?”</td><td>Live status, due date and who has it, for every requester and partner</td></tr>
              <tr><td>Rate change: two days of “is this still running?”</td><td>Every approved item that quotes the old rate, found before the change takes effect</td></tr>
              <tr><td>Audit: a week of searching Outlook</td><td>One-click evidence pack: version, content hash, findings, approver, rules version</td></tr>
              <tr><td>10,000 affiliates</td><td>Approved templates for the long tail: exact matches approved instantly, 10% spot-checked</td></tr>
            </tbody>
          </table>
        </div>
        <div className="card pad">
          <h2>Design principles</h2>
          <ul className="principles">
            <li><b>Deterministic checks, no AI in the decision path.</b> Every finding comes from a rule in the versioned checklist and quotes the exact text. Same input, same result.</li>
            <li><b>Nothing approves an item but a person.</b> The pre-check can only add findings. A clean pre-check means “no automated findings”, never “compliant”. The one exception is an exact match to a template a named person approved, and those are spot-checked.</li>
            <li><b>Missing information never passes.</b> A rule that can't be evaluated becomes “needs a person”.</li>
            <li><b>Blocking vs advisory, measured.</b> Only hard checklist rules block. Judgment calls are advisory and show how the team decided similar wording before. Each rule's dismissal rate is tracked, so noisy rules get fixed before they cause alert fatigue.</li>
            <li><b>Dismissing a blocking finding needs a reason, a note and a second approver.</b> That is exactly the pattern the historical audit flagged.</li>
            <li><b>No data leaves.</b> The checks run locally; there is no cloud model. In this demo everything runs in your browser.</li>
          </ul>
          <details>
            <summary>How this relates to the historical consistency audit</summary>
            <p>The same rules engine powers the counsel-directed audit of past decisions (the command-line tool in this repository). This tool's tracker export uses the old spreadsheet's columns, so the audit can read new records too. The audit's privileged outputs are not used here; this tool's records are ordinary business records.</p>
          </details>
        </div>
      </div>
    </div>
  );
}
