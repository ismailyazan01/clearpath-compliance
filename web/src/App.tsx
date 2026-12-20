import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Role, User } from '../../src/review/model.js';
import { markNotificationsRead, visibleItems } from '../../src/review/workflow.js';
import { laneOf } from '../../src/review/routing.js';
import { act, resetDemo, storageWarning, switchUser, useStore } from './store';
import { go, home, href, useRoute } from './router';
import { ago } from './lib/format';
import { Avatar, PageHead, Panel } from './components/ui';
import { Icon } from './components/icons';
import { Start } from './pages/Start';
import { MyItems } from './pages/MyItems';
import { Submit } from './pages/Submit';
import { Templates } from './pages/Templates';
import { ItemPage } from './pages/ItemPage';
import { Queue } from './pages/Queue';
import { AllItems } from './pages/AllItems';
import { Live } from './pages/Live';
import { PipelinePage } from './pages/Pipeline';
import { ModelPage } from './pages/Model';
import { Dashboard } from './pages/Dashboard';
import { Rules } from './pages/Rules';
import { Audit } from './pages/Audit';

const ROLE_GROUP: Record<Role, string> = {
  requester: 'Marketing', affiliate_manager: 'Affiliate team', partner: 'Affiliate partners',
  reviewer: 'Compliance reviewers', lead: 'Compliance leads', legal: 'Legal',
};

interface NavItem { path: string; label: string; icon: ReactNode; count?: number; sub?: boolean }
interface NavGroup { label: string; items: NavItem[] }

function navFor(me: User, counts: { queue: number; mine: number; action: number; escalations: number }): NavGroup[] {
  const pipeline: NavItem = { path: '/pipeline', label: 'Pipeline', icon: <Icon.Pipeline /> };
  const model: NavItem = { path: '/pipeline/model', label: 'Probability model', icon: <Icon.Model />, sub: true };
  const all: NavItem = { path: '/items', label: 'All items', icon: <Icon.List /> };
  const live: NavItem = { path: '/live', label: 'Live registry', icon: <Icon.Pulse /> };
  const rules: NavItem = { path: '/rules', label: 'Rules', icon: <Icon.Book /> };
  const audit: NavItem = { path: '/audit', label: 'Audit log', icon: <Icon.Shield /> };
  switch (me.role) {
    case 'requester': case 'affiliate_manager': case 'partner': {
      const create: NavItem[] = [{ path: '/new', label: 'New submission', icon: <Icon.Plus /> }];
      if (me.role !== 'requester') create.push({ path: '/templates', label: 'Approved templates', icon: <Icon.Copy /> });
      return [
        { label: 'Your work', items: [{ path: '/mine', label: 'My items', icon: <Icon.Inbox />, count: counts.action }, pipeline, model, { ...live, label: 'Live and expiring' }] },
        { label: 'Create', items: create },
      ];
    }
    case 'reviewer':
      return [{ label: 'Review', items: [{ path: '/queue', label: 'Queue', icon: <Icon.Board />, count: counts.mine }, pipeline, model, all] }, { label: 'Registry', items: [live, rules] }];
    case 'lead':
      return [
        { label: 'Review', items: [{ path: '/queue', label: 'Queue', icon: <Icon.Board />, count: counts.queue }, pipeline, model, all] },
        { label: 'Oversight', items: [{ path: '/dashboard', label: 'Dashboard', icon: <Icon.Chart /> }, audit] },
        { label: 'Registry', items: [live, rules] },
      ];
    case 'legal':
      return [{ label: 'Review', items: [{ path: '/queue', label: 'Escalations', icon: <Icon.Board />, count: counts.escalations }, pipeline, model, all] }, { label: 'Oversight', items: [audit] }];
  }
}

export function App() {
  const { s, me } = useStore();
  const route = useRoute();
  const page = route[0] ?? '';
  const [menu, setMenu] = useState(false);
  // The sidebar sticks below the header; the header grows when the demo line wraps.
  const header = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = header.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!page && me) window.location.replace(href(home(me))); }, [page, me]);
  useEffect(() => { setMenu(false); }, [page, route[1]]);
  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [menu]);

  const mine = me ? visibleItems(s, me) : [];
  const counts = {
    queue: s.items.filter((i) => laneOf(i)).length,
    mine: me ? s.items.filter((i) => laneOf(i) && (i.assigneeId === me.id || laneOf(i) === 'spot_check' || (laneOf(i) === 'second_approval' && me.role === 'lead'))).length : 0,
    action: mine.filter((i) => i.status === 'changes_requested' || i.reReview || i.status === 'draft').length,
    escalations: s.items.filter((i) => i.status === 'escalated').length,
  };
  const unread = me ? s.notifications.filter((n) => n.userId === me.id && !n.read).length : 0;
  const groups = Object.entries(ROLE_GROUP).map(([role, label]) => [label, s.users.filter((u) => u.role === role)] as const);
  const current = page === 'pipeline' && route[1] === 'model' ? '/pipeline/model' : `/${page}`;
  const requesterSide = me && (me.role === 'requester' || me.role === 'affiliate_manager' || me.role === 'partner');

  let body;
  switch (page) {
    case '': case 'start': body = <Start />; break;
    case 'mine': body = <MyItems />; break;
    case 'new': body = <Submit key={`new-${route[1] ?? ''}`} />; break;
    case 'templates': body = <Templates />; break;
    case 'item': body = route[2] === 'revise' ? <Submit key={`rev-${route[1]}`} reviseId={route[1]} /> : <ItemPage key={route[1]} id={route[1]} />; break;
    case 'queue': body = <Queue />; break;
    case 'items': body = <AllItems key={window.location.hash} />; break;
    case 'live': body = <Live />; break;
    case 'pipeline': body = route[1] === 'model' ? <ModelPage /> : <PipelinePage key={window.location.hash} />; break;
    case 'dashboard': body = <Dashboard />; break;
    case 'rules': body = <Rules />; break;
    case 'audit': body = <Audit />; break;
    case 'notifications': body = <Notifications />; break;
    default: body = <p className="empty">Page not found. <a href={href(home(me))}>Go to your start page</a></p>;
  }
  const signedIn = !!me;

  return (
    <>
      <header className="header" ref={header}>
        <div className="demo">
          <div className="bar">
            <span>Demo with synthetic data, saved only in this browser. ClearPath Financial and everyone in it are fictional.</span>
            {storageWarning && <span className="warn">{storageWarning}</span>}
            <a href={href('/start')}>How it works</a>
            <button className="link" onClick={() => { if (confirm('Reset all demo data to a fresh simulated history? Your changes in this browser will be lost.')) { resetDemo(); window.location.hash = href(home(me)); } }}>Reset demo data</button>
          </div>
        </div>
        <div className="topbar">
          {signedIn && <button className="icon-button menu-button" aria-label="Open navigation" aria-expanded={menu} aria-controls="sidebar" onClick={() => setMenu(true)}><Icon.Menu /></button>}
          <a className="brand" href={href(home(me))}><span className="logo" aria-hidden><Icon.Logo /></span><span className="label">ClearPath Review</span></a>
          {signedIn && (
            <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); const q = new FormData(e.currentTarget).get('q'); go(`/items${q ? `?q=${encodeURIComponent(String(q))}` : ''}`); }}>
              <Icon.Search />
              <input type="search" name="q" placeholder="Search items and ad copy" aria-label="Search items and ad copy" key={page} defaultValue={page === 'items' ? new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('q') ?? '' : ''} />
            </form>
          )}
          <span className="spacer" />
          {requesterSide && <a className="button primary create" href={href('/new')}><Icon.Plus /><span className="label">Create</span></a>}
          {signedIn && (
            <a className="button icon-button" href={href('/notifications')} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-current={current === '/notifications' ? 'page' : undefined}>
              <Icon.Bell />{unread > 0 && <span className="dot-badge" aria-hidden>{unread > 99 ? '99+' : unread}</span>}
            </a>
          )}
          <span className="who">
            {me && <Avatar user={me} size={28} />}
            <label htmlFor="who" className="visually-hidden">Acting as</label>
            <select id="who" value={me?.id ?? ''} title="Acting as" onChange={(e) => { switchUser(e.target.value); window.location.hash = href(home(s.users.find((x) => x.id === e.target.value))); }}>
              {!me && <option value="">Choose a person</option>}
              {groups.map(([label, users]) => (
                <optgroup key={label} label={label}>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </optgroup>
              ))}
            </select>
          </span>
        </div>
      </header>
      <div className="shell" style={signedIn ? undefined : { gridTemplateColumns: 'minmax(0, 1fr)' }}>
        {me && (
          <>
            <aside id="sidebar" className={`sidebar${menu ? ' open' : ''}`} aria-label="Navigation">
              <div className="project">
                <span className="logo big" aria-hidden><Icon.Logo size={18} /></span>
                <div><div className="name">ClearPath Review</div><div className="kind">Marketing compliance</div></div>
              </div>
              {navFor(me, counts).map((g) => (
                <nav key={g.label} className="nav-group" aria-label={g.label}>
                  <div className="nav-label">{g.label}</div>
                  {g.items.map((n) => (
                    <a key={n.path} className={`nav-link${n.sub ? ' sub' : ''}`} href={href(n.path)} onClick={() => setMenu(false)} aria-current={current === n.path ? 'page' : undefined}>
                      {n.icon}<span>{n.label}</span>{n.count ? <span className="badge">{n.count}</span> : null}
                    </a>
                  ))}
                </nav>
              ))}
              <div className="foot">Dates and times follow the company clock, {s.settings.timeZone.replace('_', ' ')}.</div>
            </aside>
            <div className={`scrim${menu ? ' open' : ''}`} onClick={() => setMenu(false)} aria-hidden />
          </>
        )}
        <main>{me || page === 'start' || page === '' ? body : <Start />}</main>
      </div>
    </>
  );
}

function Notifications() {
  const { s, me } = useStore();
  const notes = me ? s.notifications.filter((n) => n.userId === me.id).slice(-60).reverse() : [];
  const unread = notes.some((n) => !n.read);
  // Opening the page marks everything read; what was unread stays marked "new" while the page is open.
  const [fresh] = useState(() => new Set(notes.filter((n) => !n.read).map((n) => n.id)));
  useEffect(() => { if (me && unread) act((st) => markNotificationsRead(st, me.id)); }, [me, unread]);
  if (!me) return null;
  return (
    <div className="stack" style={{ maxWidth: 880 }}>
      <PageHead title="Notifications" lede={`What changed on items ${me.name.split(' ')[0]} is part of, newest first.`} />
      <Panel>
        {notes.length === 0 ? <p className="empty">No notifications</p> : (
          <ul className="timeline">
            {notes.map((n) => (
              <li key={n.id}>
                <span className="muted">{ago(n.at)}</span>
                <span>{n.itemId ? <a href={href(`/item/${n.itemId}`)}>{n.text}</a> : n.text}{fresh.has(n.id) && <span className="badge" style={{ marginLeft: 8, background: 'var(--selected)', color: 'var(--selected-text)' }}>New</span>}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
