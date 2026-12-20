// Dashboard panel: is any reviewer notably looser or stricter than the rest of the team?
import type { ReviewState } from '../../../src/review/model.js';
import type { ReferenceData } from '../../../src/types.js';
import { REVIEWER_CONSISTENCY, reviewerConsistency, type ConsistencyMeasure } from '../../../src/review/metrics.js';
import { userById } from '../../../src/review/workflow.js';
import { pct } from '../lib/format';
import { Lozenge, Panel, Person, type Tone } from './ui';

type Kind = 'judgment' | 'blocking' | 'added';

const WORDS: Record<Kind, { higher: string; lower: string }> = {
  judgment: { higher: 'Accepts more', lower: 'Accepts less' },
  blocking: { higher: 'Dismisses more', lower: 'Dismisses fewer' },
  added: { higher: 'Adds more', lower: 'Adds fewer' },
};

function Verdict({ m, kind, names }: { m: ConsistencyMeasure; kind: Kind; names: (ids: string[]) => string }) {
  const tone: Tone = m.verdict === 'higher' || m.verdict === 'lower' ? 'moved' : m.verdict === 'in line' ? 'success' : 'default';
  const label = m.verdict === 'higher' ? WORDS[kind].higher : m.verdict === 'lower' ? WORDS[kind].lower : m.verdict === 'in line' ? 'In line' : 'Too few cases';
  const title = [
    `z = ${m.z.toFixed(2)}; a difference counts past ${REVIEWER_CONSISTENCY.z} with at least ${REVIEWER_CONSISTENCY.minN} comparable cases each side.`,
    m.without.length ? `Compared without ${names(m.without)}, flagged on this measure.` : '',
  ].filter(Boolean).join(' ');
  return <Lozenge tone={tone} title={title}>{label}</Lozenge>;
}

function Cell({ m, kind, names }: { m: ConsistencyMeasure; kind: Kind; names: (ids: string[]) => string }) {
  if (!m.n) return <td className="muted">No comparable cases</td>;
  return (
    <td>
      <div className="consistency-cell">
        <span><b className="num">{pct(m.rate)}</b> <span className="muted">of {m.n}</span></span>
        <span className="muted">Team {pct(m.othersRate)} of {m.othersN}{m.without.length ? `, without ${names(m.without)}` : ''}</span>
        <Verdict m={m} kind={kind} names={names} />
      </div>
    </td>
  );
}

export function ReviewerConsistencyPanel({ s, ref, today }: { s: ReviewState; ref: ReferenceData; today: string }) {
  const { rows, byFeature } = reviewerConsistency(s, ref, today);
  const names = (ids: string[]) => ids.map((id) => userById(s, id).name).join(', ');
  const features = byFeature.filter((f) => f.measure.n >= 5);
  return (
    <Panel title="Reviewer consistency" end={<span className="muted">Last 13 weeks</span>}>
      <p className="muted" style={{ marginTop: -8 }}>
        Each reviewer compared with the rest of the team on the same wording, rule or product, so a reviewer who mostly handles one product isn't measured against another.
        A difference counts only past z {REVIEWER_CONSISTENCY.z} (about 1 in 100 by chance) with at least {REVIEWER_CONSISTENCY.minN} comparable cases each side, the same thresholds as the historical audit.
        Once someone is flagged, the others are compared without them. For calibration conversations, not performance ratings.
      </p>
      {rows.length === 0 ? <p className="empty">No reviewer decisions yet</p> : (
        <div className="table consistency">
          <table>
            <thead><tr><th>Reviewer</th><th>Judgment calls accepted as written</th><th>Blocking findings dismissed</th><th>Reviews where they added a finding</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Person user={r} /></td>
                  <Cell m={r.judgment} kind="judgment" names={names} />
                  <Cell m={r.blocking} kind="blocking" names={names} />
                  <Cell m={r.added} kind="added" names={names} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {features.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary>By judgment call</summary>
          <div className="table consistency">
            <table>
              <thead><tr><th>Reviewer</th><th>Wording</th><th className="num">Accepted as written</th><th className="num">Team</th><th>Result</th></tr></thead>
              <tbody>
                {features.map((f) => (
                  <tr key={`${f.reviewerId}-${f.featureId}`}>
                    <td><Person user={userById(s, f.reviewerId)} /></td>
                    <td><span className="item-id">{f.featureId}</span>{f.title}</td>
                    <td className="num">{pct(f.measure.rate)} <span className="muted">of {f.measure.n}</span></td>
                    <td className="num">{pct(f.measure.othersRate)} <span className="muted">of {f.measure.othersN}</span></td>
                    <td><Verdict m={f.measure} kind="judgment" names={names} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small faint">Single wordings rarely have enough cases to judge on their own; the row above pools them, compared wording by wording.</p>
        </details>
      )}
    </Panel>
  );
}
