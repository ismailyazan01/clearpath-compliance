// "Acting as" person picker for the demo: grouped, searchable, filterable by group.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '../../../src/review/model.js';

type Group = 'Marketing' | 'Affiliate' | 'Compliance' | 'Legal';
const GROUPS: Group[] = ['Marketing', 'Affiliate', 'Compliance', 'Legal'];

const groupOf = (u: User): Group =>
  u.role === 'requester' ? 'Marketing'
    : u.role === 'affiliate_manager' || u.role === 'partner' ? 'Affiliate'
      : u.role === 'legal' ? 'Legal' : 'Compliance';

const BADGE: Partial<Record<User['role'], string>> = { affiliate_manager: 'Internal', partner: 'Partner', lead: 'Lead', reviewer: 'Reviewer' };
// Order inside a group: internal before partners, leads before reviewers.
const RANK: Record<User['role'], number> = { requester: 0, affiliate_manager: 0, partner: 1, lead: 0, reviewer: 1, legal: 0 };

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function PersonPicker({ users, me, onPick }: { users: User[]; me?: User; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Group | 'All'>('All');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const sorted = useMemo(() => GROUPS.flatMap((g) => users.filter((u) => groupOf(u) === g).map((u, i) => ({ u, i })).sort((a, b) => RANK[a.u.role] - RANK[b.u.role] || a.i - b.i).map((x) => x.u)), [users]);
  const needle = q.trim().toLowerCase();
  const shown = sorted.filter((u) => (filter === 'All' || groupOf(u) === filter)
    && (!needle || `${u.name} ${u.title} ${groupOf(u)} ${BADGE[u.role] ?? ''}`.toLowerCase().includes(needle)));

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    search.current?.focus();
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => { setActive(Math.max(0, shown.findIndex((u) => u.id === me?.id))); }, [open, q, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (u: User) => { setOpen(false); setQ(''); setFilter('All'); onPick(u.id); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(shown.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && shown[active]) { e.preventDefault(); pick(shown[active]); }
  };

  return (
    <div className="picker" ref={root} onKeyDown={onKey}>
      <button className="picker-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        {me ? <span className="av on-light" aria-hidden>{initials(me.name)}</span> : <span className="av" aria-hidden>?</span>}
        <span className="picker-who">
          <span className="picker-label">Acting as</span>
          <span className="picker-name">{me?.name ?? 'Choose a person'}</span>
        </span>
        {me && <span className="picker-badge">{groupOf(me)}</span>}
        <svg className="picker-chev" width="12" height="16" viewBox="0 0 12 16" aria-hidden><path d="M2.5 6 6 2.5 9.5 6M2.5 10 6 13.5 9.5 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="picker-panel">
          <div className="picker-search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input ref={search} type="text" placeholder="Search people or roles" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people or roles" />
          </div>
          <div className="picker-chips" role="group" aria-label="Filter by group">
            {(['All', ...GROUPS] as const).map((g) => <button key={g} className={filter === g ? 'on' : ''} aria-pressed={filter === g} onClick={() => setFilter(g)}>{g}</button>)}
          </div>
          <div className="picker-list" role="listbox" aria-label="People">
            {shown.length === 0 && <div className="picker-empty">No one matches.</div>}
            {GROUPS.map((g) => {
              const people = shown.filter((u) => groupOf(u) === g);
              if (!people.length) return null;
              return (
                <div key={g}>
                  <div className="picker-group"><span>{g}</span><span>{people.length}</span></div>
                  {people.map((u) => {
                    const sel = u.id === me?.id;
                    const idx = shown.indexOf(u);
                    return (
                      <button key={u.id} role="option" aria-selected={sel} title={u.title} data-user={u.id}
                        className={`picker-row${sel ? ' sel' : ''}${idx === active ? ' act' : ''}`}
                        onMouseEnter={() => setActive(idx)} onClick={() => pick(u)}>
                        <span className="av" aria-hidden>{initials(u.name)}</span>
                        <span className="picker-row-name">{u.name}</span>
                        {BADGE[u.role] && <span className="picker-badge">{BADGE[u.role]}</span>}
                        {sel && <svg className="picker-check" width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
