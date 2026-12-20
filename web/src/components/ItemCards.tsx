// Items as cards in a row that scrolls sideways: one column per item, the item on top and its
// fields stacked below in a fixed order. Every card in a row shares the same field rows (CSS
// subgrid), so a field sits at the same height across the row and the row reads like a table
// turned on its side.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { ReviewState, Submission } from '../../../src/review/model.js';
import { userById } from '../../../src/review/workflow.js';
import { href } from '../router';
import { ago, fmtDate } from '../lib/format';
import { Avatar, Due, Person, StatusText, segmentText } from './ui';
import { Icon } from './icons';

export interface Field { label: string; value: (it: Submission) => ReactNode }

const dash = <span className="faint">-</span>;

export const FIELDS = {
  status: (): Field => ({ label: 'Status', value: (it) => <StatusText it={it} /> }),
  round: (): Field => ({ label: 'Round', value: (it) => (it.versions.length ? it.versions.length : dash) }),
  requester: (s: ReviewState): Field => ({ label: 'Requester', value: (it) => <Person user={userById(s, it.requesterId)} /> }),
  assignee: (s: ReviewState): Field => ({ label: 'Reviewer', value: (it) => <Person user={it.assigneeId ? userById(s, it.assigneeId) : undefined} /> }),
  due: (): Field => ({ label: 'Due', value: (it) => <Due it={it} /> }),
  updated: (s: ReviewState): Field => ({ label: 'Updated', value: (it) => <span className="muted">{ago(lastActivity(s, it))}</span> }),
  live: (): Field => ({ label: 'Live', value: (it) => (it.launchedAt ? `Since ${fmtDate(it.launchedAt)}` : <span className="warn">Not marked live</span>) }),
  expires: (): Field => ({ label: 'Approval expires', value: (it) => fmtDate(it.decisions.at(-1)?.expiresOn, { year: true }) || dash }),
  date: (label: string, get: (it: Submission) => string | undefined): Field => ({ label, value: (it) => fmtDate(get(it)) || dash }),
  text: (label: string, get: (it: Submission) => ReactNode): Field => ({ label, value: get }),
};

export function lastActivity(s: ReviewState, it: Submission): string {
  for (let i = s.events.length - 1; i >= 0; i--) if (s.events[i].itemId === it.id) return s.events[i].at;
  return it.createdAt;
}

function ItemCard({ it, fields, s }: { it: Submission; fields: Field[]; s: ReviewState }) {
  const seg = segmentText(it, s);
  return (
    <a className="card" href={href(`/item/${it.id}`)} data-id={it.id}>
      <div className="card-head">
        <div className="card-key">
          <span className="item-type" aria-hidden><Icon.Doc /></span>
          <span className="key">{it.id}</span>
          {it.assigneeId && <Avatar user={userById(s, it.assigneeId)} size={24} />}
        </div>
        <div className="card-title">{it.title || <i className="faint">Untitled draft</i>}</div>
        <div className="card-seg" title={seg}>{seg}</div>
      </div>
      {fields.map((f) => (
        <div key={f.label} className="card-field">
          <div className="label">{f.label}</div>
          <div className="value">{f.value(it)}</div>
        </div>
      ))}
    </a>
  );
}

/** Track whether a scroller has more content to either side, for the arrow buttons and edge fades. */
function useEdges(ref: RefObject<HTMLDivElement | null>, deps: unknown[]) {
  const [edges, setEdges] = useState({ prev: false, next: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const prev = el.scrollLeft > 2;
    const next = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((e) => (e.prev === prev && e.next === next ? e : { prev, next }));
  }, [ref]);
  useLayoutEffect(update, [update, ...deps]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, update, ...deps]);
  return [edges, update] as const;
}

/**
 * A row of item cards that scrolls left and right: with a trackpad or shift and the wheel, with
 * the arrow buttons at the edges, or with the arrow keys once a card has focus.
 */
export function CardRow({ items, fields, s, empty, label, step = 60 }: { items: Submission[]; fields: Field[]; s: ReviewState; empty?: ReactNode; label: string; step?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(step);
  const shown = items.slice(0, limit);
  const [edges, update] = useEdges(ref, [shown.length, fields.length]);
  if (!items.length) return <div className="cards-empty">{empty ?? 'Nothing here'}</div>;

  const page = (dir: number) => {
    const el = ref.current!;
    el.scrollBy({ left: dir * Math.max(268, el.clientWidth - 268), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    const cards = [...ref.current!.querySelectorAll<HTMLElement>('.card')];
    const i = cards.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? cards.length - 1 : i + (e.key === 'ArrowRight' ? 1 : -1);
    const target = cards[Math.max(0, Math.min(cards.length - 1, j))];
    e.preventDefault();
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  };

  return (
    <div className={`card-row${edges.prev ? ' can-prev' : ''}${edges.next ? ' can-next' : ''}`}>
      <div className="cards" ref={ref} onScroll={update} onKeyDown={onKey} aria-label={label} role="group"
        style={{ '--rows': fields.length + 1 } as CSSProperties}>
        {shown.map((it) => <ItemCard key={it.id} it={it} fields={fields} s={s} />)}
        {items.length > limit && (
          <button className="card more" onClick={() => setLimit(limit + step)}>
            <Icon.Plus />
            <span>Show {Math.min(step, items.length - limit)} more</span>
            <span className="small faint">{items.length - limit} not shown</span>
          </button>
        )}
      </div>
      {edges.prev && <button className="scroll-btn prev" aria-label={`Scroll ${label} left`} onClick={() => page(-1)}><Icon.ChevronLeft /></button>}
      {edges.next && <button className="scroll-btn next" aria-label={`Scroll ${label} right`} onClick={() => page(1)}><Icon.ChevronRight /></button>}
    </div>
  );
}

export interface Lane { key: string; title: ReactNode; help?: ReactNode; items: Submission[] }

/** Swimlanes: one collapsible card row per group. Empty groups are left out. */
export function Swimlanes({ lanes, fields, s, empty }: { lanes: Lane[]; fields: Field[]; s: ReviewState; empty?: ReactNode }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const shown = lanes.filter((l) => l.items.length);
  if (!shown.length) return <div className="cards-empty">{empty ?? 'Nothing here'}</div>;
  const toggle = (k: string) => setClosed((c) => { const n = new Set(c); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div className="lanes">
      {shown.map((l) => (
        <section key={l.key} className="lane" aria-label={typeof l.title === 'string' ? l.title : l.key}>
          <div className="lane-head">
            <button aria-expanded={!closed.has(l.key)} onClick={() => toggle(l.key)}><Icon.ChevronDown />{l.title}</button>
            <span className="badge">{l.items.length}</span>
            {l.help && <span className="muted">{l.help}</span>}
          </div>
          {!closed.has(l.key) && <CardRow items={l.items} fields={fields} s={s} label={typeof l.title === 'string' ? l.title : l.key} />}
        </section>
      ))}
    </div>
  );
}
