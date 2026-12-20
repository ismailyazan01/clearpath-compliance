import { useState, type ReactNode } from 'react';
import type { Finding, ReviewState, Status, Submission } from '../../../src/review/model.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL, STATUS_LABEL } from '../../../src/review/model.js';
import type { Span } from '../../../src/types.js';
import { LANE_LABEL, laneOf, launchRisk } from '../../../src/review/routing.js';
import { dueText, todayIso } from '../lib/format';

const STATUS_TONE: Record<Status, string> = {
  draft: 'neutral', submitted: 'blue', in_review: 'blue', changes_requested: 'warning', escalated: 'serious',
  pending_second_approval: 'serious', approved: 'good', approved_with_conditions: 'good', rejected: 'critical', withdrawn: 'neutral', retired: 'neutral',
};
const STATUS_ICON: Partial<Record<Status, string>> = { approved: '✓', approved_with_conditions: '✓', rejected: '✕', changes_requested: '↺', escalated: '↗', pending_second_approval: '✎' };

export function StatusPill({ status, it }: { status: Status; it?: Submission }) {
  const expired = it && (status === 'approved' || status === 'approved_with_conditions') && it.decisions.at(-1)?.expiresOn && it.decisions.at(-1)!.expiresOn! <= todayIso();
  if (expired) return <span className="pill neutral">Expired</span>;
  return <span className={`pill ${STATUS_TONE[status]}`}>{STATUS_ICON[status] && <span className="ic" aria-hidden>{STATUS_ICON[status]}</span>}{STATUS_LABEL[status]}</span>;
}

export function LanePill({ it }: { it: Submission }) {
  const l = laneOf(it);
  if (!l) return null;
  const tone = l === 'attention' ? 'critical' : l === 'standard' ? 'warning' : l === 'fast' ? 'good' : l === 'spot_check' ? 'blue' : 'serious';
  const short: Record<string, string> = { attention: 'Needs attention', standard: 'Judgment calls', fast: 'Fast lane', spot_check: 'Spot check', escalated: 'Escalated', second_approval: 'Second approval' };
  return <span className={`pill ${tone}`} title={LANE_LABEL[l]}>{short[l]}</span>;
}

export function Due({ it }: { it: Submission }) {
  const due = it.status === 'escalated' ? it.escalations.at(-1)?.dueBy : it.dueBy;
  const d = dueText(due);
  const risk = launchRisk(it, todayIso());
  return (
    <span className="stack tight">
      {d && <span className={`tone-${d.tone} nowrap small`}>{d.text}</span>}
      {risk === 'at_risk' && <span className="small tone-warning nowrap" title="Target launch is before the review is due">Launch at risk</span>}
      {risk === 'late' && <span className="small tone-critical nowrap">Launch date passed</span>}
    </span>
  );
}

export function Segment({ it, s }: { it: Submission; s: ReviewState }) {
  const partner = it.partnerId ? s.partners.find((p) => p.id === it.partnerId)?.name : undefined;
  return (
    <span className="small muted">
      {PRODUCT_LABEL[it.product]} · {OFFER_LABEL[it.offerType]} · {CHANNEL_LABEL[it.channel]}{it.platform ? ` (${it.platform})` : ''}{partner ? ` · ${partner}` : ''}
    </span>
  );
}

export function Kind({ kind }: { kind: Finding['kind'] | 'added' }) {
  const label = { blocking: '✕ Blocking', needs_human: '? Needs a person', advisory: '! Judgment call', added: '+ Added by reviewer' }[kind];
  return <span className={`kind ${kind}`}>{label}</span>;
}

/** Ad copy with evidence spans highlighted. */
export function HighlightedCopy({ copy, findings, focusKey, dismissed = new Set<string>() }: { copy: string; findings: Finding[]; focusKey?: string; dismissed?: Set<string> }) {
  type M = Span & { kind: string; key: string };
  const marks: M[] = [];
  const pri = { blocking: 0, needs_human: 1, advisory: 2 };
  for (const f of [...findings].sort((a, b) => pri[a.kind] - pri[b.kind])) {
    for (const e of f.evidence) {
      if (marks.some((m) => e.start < m.end && m.start < e.end)) continue;
      marks.push({ ...e, kind: dismissed.has(f.key) ? 'dismissed' : f.kind, key: f.key });
    }
  }
  marks.sort((a, b) => a.start - b.start);
  const out: ReactNode[] = [];
  let pos = 0;
  marks.forEach((m, i) => {
    if (m.start > pos) out.push(copy.slice(pos, m.start));
    out.push(<mark key={i} className={`${m.kind}${m.key === focusKey ? ' focus' : ''}`}>{copy.slice(m.start, m.end)}</mark>);
    pos = m.end;
  });
  if (pos < copy.length) out.push(copy.slice(pos));
  return <div className="copybox">{out}</div>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'good' | 'warning' | 'critical' | 'serious'; children: ReactNode }) {
  const ic = { info: 'i', good: '✓', warning: '!', critical: '✕', serious: '!' }[tone];
  return <div className={`notice ${tone}`} role={tone === 'critical' ? 'alert' : undefined}><span className="ic" aria-hidden>{ic}</span><div className="grow">{children}</div></div>;
}

export function ErrorText({ error }: { error?: string }) {
  return error ? <div className="error-banner" role="alert">{error}</div> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>)}
    </div>
  );
}

export function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <div className="card tile"><div className="label">{label}</div><div className="value">{value}</div>{sub && <div className="sub">{sub}</div>}</div>;
}

/** Small inline form toggled by a button (approve with conditions, reject, escalate...). */
export function Reveal({ label, className, children, disabled }: { label: string; className?: string; disabled?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className={className} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>;
  return <div className="card pad stack" style={{ width: '100%' }}>{children(() => setOpen(false))}</div>;
}

export function Quote({ text }: { text: string }) {
  return <div className="quote">“{text}”</div>;
}
