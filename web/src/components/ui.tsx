import { useState, type ReactNode } from 'react';
import type { Finding, ReviewState, Status, Submission, User } from '../../../src/review/model.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL, STATUS_LABEL } from '../../../src/review/model.js';
import type { Stage } from '../../../src/review/pipeline.js';
import { SYSTEM } from '../../../src/review/workflow.js';
import type { Span } from '../../../src/types.js';
import { launchRisk } from '../../../src/review/routing.js';
import { dueText, todayIso } from '../lib/format';
import { Icon } from './icons';

export type Tone = 'default' | 'inprogress' | 'success' | 'removed' | 'moved' | 'new';

const STATUS_TONE: Record<Status, Tone> = {
  draft: 'default', submitted: 'default', in_review: 'inprogress', changes_requested: 'moved', escalated: 'new',
  pending_second_approval: 'inprogress', approved: 'success', approved_with_conditions: 'success', rejected: 'removed', withdrawn: 'default', retired: 'default',
};

export const STAGE_TONE: Record<Stage | 'new', Tone> = {
  new: 'default', draft: 'default', queue: 'default', review: 'inprogress', escalated: 'new', second: 'inprogress',
  changes: 'moved', approved: 'success', live: 'success', closed: 'default',
};

/** The bold color of each tone, for small marks next to text (never for the text itself). */
export const TONE_MARK: Record<Tone, string> = {
  default: '#8590a2', inprogress: '#1d7afc', success: '#22a06b', removed: '#e2483d', moved: '#e2b203', new: '#8270db',
};

export function Lozenge({ tone = 'default', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span className={`lozenge${tone === 'default' ? '' : ` ${tone}`}`} title={title}>{children}</span>;
}

export const isExpired = (it: Submission) =>
  (it.status === 'approved' || it.status === 'approved_with_conditions') && !!it.decisions.at(-1)?.expiresOn && it.decisions.at(-1)!.expiresOn! <= todayIso();

/** An item's status as a lozenge. An approval past its expiry date reads "Approval expired". */
export function StatusText({ it }: { it: Submission }) {
  if (isExpired(it)) return <Lozenge tone="removed">Approval expired</Lozenge>;
  return <Lozenge tone={STATUS_TONE[it.status]}>{STATUS_LABEL[it.status]}</Lozenge>;
}

const AVATAR = ['#0055cc', '#216e4e', '#5e4db2', '#ae2e24', '#a54800', '#206a83', '#943d73', '#44546f'];

function hue(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

/** A round avatar with the person's initials; a gray one when nobody is assigned. */
export function Avatar({ user, size = 24 }: { user?: Pick<User, 'id' | 'name'>; size?: number }) {
  const style = { width: size, height: size, fontSize: size <= 20 ? 9 : size <= 24 ? 10 : 12 };
  if (!user) return <span className="avatar none" style={style} aria-hidden><Icon.Inbox size={size <= 20 ? 10 : 12} /></span>;
  const auto = user.id === SYSTEM;
  return (
    <span className="avatar" style={{ ...style, background: auto ? '#626f86' : hue(user.id) }} title={user.name} aria-hidden>
      {auto ? <Icon.Logo size={size <= 20 ? 10 : 12} /> : initials(user.name)}
    </span>
  );
}

export function Person({ user, size = 20 }: { user?: Pick<User, 'id' | 'name'>; size?: number }) {
  return <span className="person"><Avatar user={user} size={size} /><span>{user ? user.name : 'Unassigned'}</span></span>;
}

/** The due date that matters now, or a dash when nothing is due. */
export function Due({ it }: { it: Submission }) {
  const due = it.status === 'escalated' ? it.escalations.at(-1)?.dueBy : it.dueBy;
  const d = dueText(due);
  const risk = launchRisk(it, todayIso());
  return (
    <>
      {d ? <div className={`nowrap ${d.tone}`}>{d.text}</div> : <div className="faint">-</div>}
      {risk === 'at_risk' && <div className="small warn" title="The target launch is before the review is due">Launch at risk</div>}
      {risk === 'late' && <div className="small bad">Launch date passed</div>}
    </>
  );
}

export function segmentText(it: Submission, s: ReviewState): string {
  const partner = it.partnerId ? s.partners.find((p) => p.id === it.partnerId)?.name : undefined;
  return [PRODUCT_LABEL[it.product], OFFER_LABEL[it.offerType], `${CHANNEL_LABEL[it.channel]}${it.platform ? ` (${it.platform})` : ''}`, partner].filter(Boolean).join(', ');
}

export const KIND_LABEL: Record<Finding['kind'] | 'added', string> = {
  blocking: 'Blocking', needs_human: 'Needs a person', advisory: 'Judgment call', added: 'Added by reviewer',
};

export const KIND_TONE: Record<Finding['kind'] | 'added', Tone> = {
  blocking: 'removed', needs_human: 'moved', advisory: 'moved', added: 'inprogress',
};

/** Ad copy with each finding's evidence marked where it sits. */
export interface CopyComment { id: string; start: number; end: number }

/**
 * Ad text with finding evidence highlighted. Ranges that comments are attached to get a light
 * underline, and the comment in focus is highlighted. The text is split at every highlight edge,
 * so the element's text is always exactly `copy` (comment selection relies on that).
 */
export function MarkedCopy({ copy, findings, focusKey, dismissed = new Set<string>(), comments = [], commentFocus }: {
  copy: string; findings: Finding[]; focusKey?: string; dismissed?: Set<string>; comments?: CopyComment[]; commentFocus?: string;
}) {
  type M = Span & { kind: string; key: string };
  const marks: M[] = [];
  const pri = { blocking: 0, needs_human: 1, advisory: 2 };
  for (const f of [...findings].sort((a, b) => pri[a.kind] - pri[b.kind])) {
    for (const e of f.evidence) {
      if (marks.some((m) => e.start < m.end && m.start < e.end)) continue;
      marks.push({ ...e, kind: dismissed.has(f.key) ? 'dismissed' : f.kind, key: f.key });
    }
  }
  const cuts = new Set([0, copy.length]);
  for (const r of [...marks, ...comments]) { cuts.add(Math.max(0, Math.min(copy.length, r.start))); cuts.add(Math.max(0, Math.min(copy.length, r.end))); }
  const edges = [...cuts].sort((a, b) => a - b);
  const out: ReactNode[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const [a, b] = [edges[i], edges[i + 1]];
    const m = marks.find((x) => x.start <= a && b <= x.end);
    const onComments = comments.filter((c) => c.start <= a && b <= c.end);
    const text = copy.slice(a, b);
    if (!m && !onComments.length) { out.push(text); continue; }
    const cls = [m?.kind, m && m.key === focusKey ? 'focus' : '', onComments.length ? 'commented' : '', onComments.some((c) => c.id === commentFocus) ? 'comment-focus' : ''].filter(Boolean).join(' ');
    out.push(<mark key={a} className={cls} data-comments={onComments.length ? onComments.map((c) => c.id).join(' ') : undefined}>{text}</mark>);
  }
  return <div className="copy">{out}</div>;
}

const NOTE_ICON = { info: Icon.Info, warn: Icon.Warning, bad: Icon.Error, good: Icon.Check };

/** A section message: a tinted box with an icon, so its meaning never rests on color alone. */
export function Note({ tone, children }: { tone?: 'good' | 'warn' | 'bad'; children: ReactNode }) {
  const I = NOTE_ICON[tone ?? 'info'];
  return <div className={`note${tone ? ` ${tone}` : ''}`} role={tone === 'bad' ? 'alert' : undefined}><I /><div>{children}</div></div>;
}

export function ErrorText({ error }: { error?: string }) {
  return error ? <Note tone="bad">{error}</Note> : null;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}>{label}</button>)}
    </div>
  );
}

export function Seg<T extends string | number>({ options, value, onChange, label }: { options: [T, string][]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([k, l]) => <button key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

export type Crumb = [label: ReactNode, href?: string];

export function Crumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumbs">
      {crumbs.map(([label, to], i) => (
        <span key={i} className="row" style={{ gap: 8 }}>
          {i > 0 && <span aria-hidden>/</span>}
          {to ? <a href={to}>{label}</a> : <span>{label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function PageHead({ title, lede, crumbs, children }: { title: ReactNode; lede?: ReactNode; crumbs?: Crumb[]; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>{crumbs && <Crumbs crumbs={crumbs} />}<h1>{title}</h1>{lede && <p className="lede">{lede}</p>}</div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function SectionHead({ title, count, children, end }: { title: ReactNode; count?: number; children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="section-head">
      <h2>{title}{count !== undefined && <span className="count">{count}</span>}</h2>
      {children && <span className="muted">{children}</span>}
      {end && <span className="end row">{end}</span>}
    </div>
  );
}

export function Stat({ label, value, unit, sub }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode }) {
  return <div className="stat"><div className="label">{label}</div><div className="figure">{value}{unit && <span className="unit">{unit}</span>}</div>{sub && <div className="sub">{sub}</div>}</div>;
}

export function Panel({ title, count, end, children, className }: { title?: ReactNode; count?: number; end?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel stack${className ? ` ${className}` : ''}`}>
      {title && <SectionHead title={title} count={count} end={end} />}
      {children}
    </section>
  );
}

/** A button that opens a small inline form in its place. */
export function Reveal({ label, className, children, disabled }: { label: string; className?: string; disabled?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className={className} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>;
  return <div className="inline-form">{children(() => setOpen(false))}</div>;
}

export function Quote({ text }: { text: string }) {
  return <q className="quote">{text}</q>;
}
