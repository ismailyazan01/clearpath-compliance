import { useEffect, useRef, useState } from 'react';
import type { Role, User } from '../../src/review/model.js';
import { markNotificationsRead, visibleItems } from '../../src/review/workflow.js';
import { laneOf } from '../../src/review/routing.js';
import { act, resetDemo, storageWarning, switchUser, useStore } from './store';
import { href, useRoute } from './router';
import { ago } from './lib/format';
import { Start } from './pages/Start';
import { MyItems } from './pages/MyItems';
import { Submit } from './pages/Submit';
import { Templates } from './pages/Templates';
import { ItemPage } from './pages/ItemPage';
import { Queue } from './pages/Queue';
import { AllItems } from './pages/AllItems';
import { Live } from './pages/Live';
import { Dashboard } from './pages/Dashboard';
import { Rules } from './pages/Rules';
import { Audit } from './pages/Audit';

const ROLE_GROUP: Record<Role, string> = {
  requester: 'Marketing requesters', affiliate_manager: 'Affiliate team', partner: 'Affiliate partners (portal)',
  reviewer: 'Compliance reviewers', lead: 'Compliance leads', legal: 'Legal',
};

type NavItem = [path: string, label: string, count?: number];

function navFor(me: User, counts: { queue: number; mine: number; action: number; escalations: number }): NavItem[] {
  switch (me.role) {
    case 'requester': case 'affiliate_manager': case 'partner': {
      const items: NavItem[] = [['/mine', 'My items', counts.action], ['/new', 'New submission']];
      if (me.role !== 'requester') items.push(['/templates', 'Approved templates']);
      items.push(['/live', 'Live & expiring'], ['/start', 'How it works']);
      return items;
    }
    case 'reviewer':
      return [['/queue', 'Queue', counts.mine], ['/items', 'All items'], ['/live', 'Live registry'], ['/rules', 'Rules'], ['/start', 'How it works']];
    case 'lead':
      return [['/queue', 'Queue', counts.queue], ['/dashboard', 'Dashboard'], ['/items', 'All items'], ['/live', 'Live registry'], ['/rules', 'Rules'], ['/audit', 'Audit log']];
    case 'legal':
      return [['/queue', 'Escalations', counts.escalations], ['/items', 'All items'], ['/audit', 'Audit log'], ['/start', 'How it works']];
  }
}

function home(me?: User): string {
  if (!me) return '/start';
  if (me.role === 'lead' || me.role === 'reviewer' || me.role === 'legal') return '/queue';
  return '/mine';
}

export function App() {
  const { s, me } = useStore();
  const route = useRoute();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (panel.current && !panel.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const page = route[0] ?? '';
  if (!page && me) { window.location.replace(href(home(me))); }

  const mine = me ? visibleItems(s, me) : [];
  const counts = {
    queue: s.items.filter((i) => laneOf(i)).length,
    mine: me ? s.items.filter((i) => laneOf(i) && (i.assigneeId === me.id || laneOf(i) === 'spot_check' || (laneOf(i) === 'second_approval' && me.role === 'lead'))).length : 0,
    action: mine.filter((i) => i.status === 'changes_requested' || i.reReview || i.status === 'draft').length,
    escalations: s.items.filter((i) => i.status === 'escalated').length,
  };
  const notes = me ? s.notifications.filter((n) => n.userId === me.id).slice(-40).reverse() : [];
  const unread = notes.filter((n) => !n.read).length;
  const groups = Object.entries(ROLE_GROUP).map(([role, label]) => [label, s.users.filter((u) => u.role === role)] as const);

  let body;
  switch (page) {
    case '': case 'start': body = <Start />; break;
    case 'mine': body = <MyItems />; break;
    case 'new': body = <Submit key={`new-${route[1] ?? ''}`} />; break;
    case 'templates': body = <Templates />; break;
    case 'item': body = route[2] === 'revise' ? <Submit key={`rev-${route[1]}`} reviseId={route[1]} /> : <ItemPage key={route[1]} id={route[1]} />; break;
    case 'queue': body = <Queue />; break;
    case 'items': body = <AllItems />; break;
    case 'live': body = <Live />; break;
    case 'dashboard': body = <Dashboard />; break;
    case 'rules': body = <Rules />; break;
    case 'audit': body = <Audit />; break;
    default: body = <div className="empty">Page not found. <a href={href(home(me))}>Go home</a></div>;
  }

  return (
    <>
      <div className="demo-strip">
        <span><b>Demo</b> · synthetic data, stored only in this browser · ClearPath Financial and everyone here are fictional</span>
        <span className="spacer" />
        {storageWarning && <span>{storageWarning}</span>}
        <button onClick={() => { if (confirm('Reset all demo data to a fresh simulated history? Your changes in this browser will be lost.')) { resetDemo(); window.location.hash = href(home(me)); } }}>Reset demo data</button>
      </div>
      <header className="top">
        <div className="inner">
          <a className="brand" href={href(home(me))}>
            <span className="logo" aria-hidden><svg width="15" height="15" viewBox="0 0 32 32"><path d="M7 16.5l6 6L25 10.5" stroke="white" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
            ClearPath Review
          </a>
          {me && (
            <nav className="main" aria-label="Main">
              {navFor(me, counts).map(([p, label, n]) => (
                <a key={p} href={href(p)} className={`/${page}` === p ? 'active' : ''}>{label}{n ? <span className="count">{n}</span> : null}</a>
              ))}
            </nav>
          )}
          <span className="spacer" />
          <div className="who">
            {me && (
              <button className="bell" aria-label={`Notifications (${unread} unread)`} onClick={() => { setOpen(!open); if (!open && unread) act((st) => markNotificationsRead(st, me.id)); }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
                {unread > 0 && <span className="dot">{unread}</span>}
              </button>
            )}
            <label className="small muted nowrap" htmlFor="who">Acting as</label>
            <select id="who" value={me?.id ?? ''} onChange={(e) => { switchUser(e.target.value); const u = s.users.find((x) => x.id === e.target.value); window.location.hash = href(home(u)); }}>
              {!me && <option value="">Choose a person…</option>}
              {groups.map(([label, users]) => (
                <optgroup key={label} label={label}>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name} - {u.title}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
        </div>
        {open && me && (
          <div className="notif-panel" ref={panel}>
            {notes.length === 0 && <div className="empty">No notifications.</div>}
            {notes.map((n) => (
              <a key={n.id} className={`n${n.read ? '' : ' unread'}`} href={n.itemId ? href(`/item/${n.itemId}`) : undefined} onClick={() => setOpen(false)}>
                <div>{n.text}</div><div className="small faint">{ago(n.at)}</div>
              </a>
            ))}
          </div>
        )}
      </header>
      <main>{me || page === 'start' || page === '' ? body : <Start />}</main>
    </>
  );
}
