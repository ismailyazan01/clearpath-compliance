import { useState } from 'react';
import type { Product } from '../../../src/types.js';
import { PRODUCT_LABEL, type Submission } from '../../../src/review/model.js';
import { LANE_HELP, LANE_LABEL, laneOf, queueOrder, type Lane } from '../../../src/review/routing.js';
import { latest, userById } from '../../../src/review/workflow.js';
import { useStore } from '../store';
import { COLS, ItemTable, type Col } from '../components/ItemTable';
import { Empty } from '../components/ui';

const ORDER: Lane[] = ['second_approval', 'spot_check', 'attention', 'standard', 'fast', 'escalated'];

const chips: Col = {
  head: 'Automated findings',
  cell: (it: Submission) => {
    const v = latest(it);
    if (!v) return null;
    const n = (k: string) => v.precheck.findings.filter((f) => f.kind === k).length;
    const done = Object.keys(v.review.dispositions).length;
    return (
      <div className="chips">
        {n('blocking') > 0 && <span className="pill critical">{n('blocking')} blocking, explained</span>}
        {n('needs_human') > 0 && <span className="pill serious">{n('needs_human')} needs a person</span>}
        {n('advisory') > 0 && <span className="pill warning">{n('advisory')} judgment</span>}
        {v.precheck.findings.length === 0 && <span className="pill good">None</span>}
        {done > 0 && <span className="pill outline">{done} decided</span>}
      </div>
    );
  },
};

export function Queue() {
  const { s, me } = useStore();
  const [scope, setScope] = useState<'mine' | 'all'>(me?.role === 'reviewer' ? 'mine' : 'all');
  const [product, setProduct] = useState<Product | ''>('');
  if (!me) return null;
  if (me.role === 'legal') {
    const esc = s.items.filter((i) => i.status === 'escalated').sort(queueOrder);
    return (
      <div className="stack">
        <div className="page-head"><div><h1>Escalations</h1><p className="muted">Questions compliance sent to legal and fair lending. Each answer is recorded on the item.</p></div></div>
        <div className="card"><ItemTable items={esc} cols={[COLS.item(s), { head: 'Question', cell: (it) => <span className="small">{it.escalations.at(-1)?.question}</span> }, { head: 'Asked by', cell: (it) => <span className="small">{userById(s, it.escalations.at(-1)!.requestedBy).name}</span> }, COLS.due()]} empty="No open escalations." /></div>
      </div>
    );
  }
  const open = s.items.filter((i) => laneOf(i) && (!product || i.product === product)).sort(queueOrder);
  const visible = scope === 'mine' ? open.filter((i) => i.assigneeId === me.id || laneOf(i) === 'spot_check' || (laneOf(i) === 'second_approval' && me.role === 'lead')) : open;
  const cols = [COLS.due(), COLS.item(s), chips, COLS.round(), COLS.requester(s), COLS.assignee(s)];
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Review queue</h1>
          <p className="muted">Ordered by due date within each lane. Lanes change how much attention an item needs; every item still gets a human review.</p>
        </div>
        <div className="row">
          <div className="segs" role="group" aria-label="Scope">
            <button className={`seg${scope === 'mine' ? ' on' : ''}`} onClick={() => setScope('mine')}>Mine</button>
            <button className={`seg${scope === 'all' ? ' on' : ''}`} onClick={() => setScope('all')}>Everyone</button>
          </div>
          <select value={product} onChange={(e) => setProduct(e.target.value as Product | '')} style={{ width: 170 }} aria-label="Product">
            <option value="">All products</option>
            {(Object.keys(PRODUCT_LABEL) as Product[]).map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}
          </select>
        </div>
      </div>
      {visible.length === 0 && <div className="card"><Empty>Nothing waiting. Switch to “Everyone” to see the whole team's queue.</Empty></div>}
      {ORDER.map((lane) => {
        const items = visible.filter((i) => laneOf(i) === lane);
        if (!items.length) return null;
        return (
          <section key={lane} className="lane">
            <div className="lane-head"><h2>{LANE_LABEL[lane]}</h2><span className="faint">{items.length}</span></div>
            <p className="small muted" style={{ marginTop: -2 }}>{LANE_HELP[lane]}</p>
            <div className="card"><ItemTable items={items} cols={lane === 'escalated' ? [...cols.slice(0, 2), { head: 'Waiting on', cell: (it) => <span className="small">{it.escalations.at(-1)?.to === 'legal' ? 'Legal' : 'Fair lending'}</span> }, COLS.assignee(s)] : cols} /></div>
          </section>
        );
      })}
    </div>
  );
}
