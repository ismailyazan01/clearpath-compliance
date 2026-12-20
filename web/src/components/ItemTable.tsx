import type { ReactNode } from 'react';
import type { ReviewState, Submission } from '../../../src/review/model.js';
import { userById } from '../../../src/review/workflow.js';
import { go } from '../router';
import { ago, fmtDate } from '../lib/format';
import { Due, Segment, StatusPill } from './ui';

export interface Col { head: string; cell: (it: Submission) => ReactNode; className?: string }

export const COLS = {
  item: (s: ReviewState): Col => ({ head: 'Item', cell: (it) => <div><div><b className="nowrap">{it.id}</b> {it.title || <i className="faint">Untitled draft</i>}</div><Segment it={it} s={s} /></div> }),
  status: (): Col => ({ head: 'Status', cell: (it) => <StatusPill status={it.status} it={it} /> }),
  round: (): Col => ({ head: 'Round', cell: (it) => (it.versions.length ? `v${it.versions.length}` : '-'), className: 'num' }),
  requester: (s: ReviewState): Col => ({ head: 'Requester', cell: (it) => <span className="small">{userById(s, it.requesterId).name}</span> }),
  assignee: (s: ReviewState): Col => ({ head: 'Reviewer', cell: (it) => <span className="small">{it.assigneeId ? userById(s, it.assigneeId).name : '-'}</span> }),
  due: (): Col => ({ head: 'Due', cell: (it) => <Due it={it} /> }),
  updated: (s: ReviewState): Col => ({ head: 'Updated', cell: (it) => <span className="small muted nowrap">{ago(lastActivity(s, it))}</span> }),
  expires: (): Col => ({ head: 'Approval expires', cell: (it) => <span className="small nowrap">{fmtDate(it.decisions.at(-1)?.expiresOn)}</span> }),
};

export function lastActivity(s: ReviewState, it: Submission): string {
  for (let i = s.events.length - 1; i >= 0; i--) if (s.events[i].itemId === it.id) return s.events[i].at;
  return it.createdAt;
}

export function ItemTable({ items, cols, empty }: { items: Submission[]; cols: Col[]; empty?: ReactNode }) {
  if (!items.length) return <div className="empty small">{empty ?? 'Nothing here.'}</div>;
  return (
    <div className="tablewrap">
      <table className="t">
        <thead><tr>{cols.map((c) => <th key={c.head}>{c.head}</th>)}</tr></thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id} className="click" tabIndex={0} onClick={() => go(`/item/${it.id}`)} onKeyDown={(e) => { if (e.key === 'Enter') go(`/item/${it.id}`); }}>
              {cols.map((c) => <td key={c.head} className={c.className}>{c.cell(it)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
