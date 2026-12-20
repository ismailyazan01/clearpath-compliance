import { useStore } from '../store';
import { visibleItems } from '../../../src/review/workflow.js';
import { href } from '../router';
import { COLS, ItemTable, lastActivity } from '../components/ItemTable';
import { Notice } from '../components/ui';
import { fmtDate } from '../lib/format';

export function MyItems() {
  const { s, me } = useStore();
  if (!me) return null;
  const mine = visibleItems(s, me).sort((a, b) => lastActivity(s, b).localeCompare(lastActivity(s, a)));
  const action = mine.filter((i) => i.status === 'changes_requested' || i.reReview || i.status === 'draft');
  const review = mine.filter((i) => ['submitted', 'in_review', 'escalated', 'pending_second_approval'].includes(i.status));
  const approved = mine.filter((i) => (i.status === 'approved' || i.status === 'approved_with_conditions') && !i.reReview);
  const closed = mine.filter((i) => ['rejected', 'withdrawn', 'retired'].includes(i.status));
  const partner = me.partnerId ? s.partners.find((p) => p.id === me.partnerId) : undefined;
  const base = [COLS.item(s), COLS.status(), COLS.round()];
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head">
        <div>
          <h1>My items</h1>
          <p className="muted">{me.role === 'affiliate_manager' ? 'Items you submitted and items from the partners you manage.' : me.role === 'partner' ? `Items from ${partner?.name}. You can only see your own content.` : 'Everything you have submitted for compliance review.'}</p>
        </div>
        <div className="row">
          {me.role !== 'requester' && <a className="btn" href={href('/templates')}>Start from a template</a>}
          {partner?.tier !== 3 && <a className="btn primary" href={href('/new')}>New submission</a>}
        </div>
      </div>
      {partner?.tier === 3 && <Notice>{partner.name} is a template-only partner: you can publish exact copies of approved templates, which are approved instantly. Anything custom goes through your affiliate manager.</Notice>}
      <section className="card">
        <div className="card-head"><h2>Needs your action <span className="faint">({action.length})</span></h2></div>
        <ItemTable items={action} cols={[...base, { head: 'What to do', cell: (it) => <span className="small">{it.status === 'draft' ? 'Finish and submit the draft' : it.reReview ? <span className="tone-warning">Update before {fmtDate(it.reReview.dueBy)}: rates change</span> : 'Revise and resubmit'}</span> }, COLS.updated(s)]} empty="Nothing needs you right now." />
      </section>
      <section className="card">
        <div className="card-head"><h2>In review <span className="faint">({review.length})</span></h2></div>
        <ItemTable items={review} cols={[...base, COLS.assignee(s), { head: 'Decision due', cell: (it) => <span className="small nowrap">{fmtDate(it.status === 'escalated' ? it.escalations.at(-1)?.dueBy : it.dueBy, true)}</span> }, COLS.updated(s)]} empty="Nothing in review." />
      </section>
      <section className="card">
        <div className="card-head"><h2>Approved <span className="faint">({approved.length})</span></h2></div>
        <ItemTable items={approved.slice(0, 40)} cols={[...base, { head: 'Live', cell: (it) => <span className="small">{it.launchedAt ? `Since ${fmtDate(it.launchedAt)}` : <span className="tone-warning">Not marked live</span>}</span> }, COLS.expires()]} empty="No approved items yet." />
      </section>
      <section className="card">
        <div className="card-head"><h2>Closed <span className="faint">({closed.length})</span></h2></div>
        <ItemTable items={closed} cols={[...base, COLS.updated(s)]} empty="Nothing closed." />
      </section>
    </div>
  );
}
