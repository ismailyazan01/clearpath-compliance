import { useMemo, useState } from 'react';
import type { Product } from '../../../src/types.js';
import { PRODUCT_LABEL, type Submission } from '../../../src/review/model.js';
import { LANE_HELP, LANE_LABEL, laneOf, queueOrder, type Lane } from '../../../src/review/routing.js';
import { latest, userById } from '../../../src/review/workflow.js';
import { useStore } from '../store';
import { CardRow, FIELDS, Swimlanes, type Field } from '../components/ItemCards';
import { StageStrip } from '../components/Pipeline';
import { PageHead, Person, Seg } from '../components/ui';

const ORDER: Lane[] = ['second_approval', 'spot_check', 'attention', 'standard', 'fast', 'escalated'];

/** What the automated checks found, in words; escalated items say who they wait on instead. */
const findings: Field = {
  label: 'Automated findings',
  value: (it: Submission) => {
    if (it.status === 'escalated') return <span className="muted">Waiting on {it.escalations.at(-1)?.to === 'legal' ? 'legal' : 'fair lending'}</span>;
    const v = latest(it);
    if (!v) return null;
    const n = (k: string) => v.precheck.findings.filter((f) => f.kind === k).length;
    const parts: [number, string, string][] = [
      [n('blocking'), 'blocking, explained', 'bad'],
      [n('needs_human'), 'needs a person', 'warn'],
      [n('advisory'), n('advisory') === 1 ? 'judgment call' : 'judgment calls', 'warn'],
    ];
    const shown = parts.filter(([k]) => k > 0);
    const decided = Object.keys(v.review.dispositions).length;
    return (
      <>
        {shown.length ? shown.map(([k, label, tone]) => <div key={label} className={tone}>{k} {label}</div>) : <div className="faint">None</div>}
        {decided > 0 && <div className="small faint">{decided} decided</div>}
      </>
    );
  },
};

export function Queue() {
  const { s, me } = useStore();
  const [scope, setScope] = useState<'mine' | 'all'>(me?.role === 'reviewer' ? 'mine' : 'all');
  const [product, setProduct] = useState<Product | ''>('');
  const open = useMemo(() => s.items.filter((i) => laneOf(i)), [s]);
  if (!me) return null;
  if (me.role === 'legal') {
    const esc = s.items.filter((i) => i.status === 'escalated').sort(queueOrder);
    return (
      <div>
        <PageHead title="Escalations" lede="Questions compliance sent to legal and fair lending. Each answer is recorded on the item." />
        <CardRow s={s} label="Escalations" items={esc} empty="No open escalations" fields={[FIELDS.status(), FIELDS.due(),
          FIELDS.text('Question', (it) => it.escalations.at(-1)?.question),
          FIELDS.text('Asked by', (it) => <Person user={userById(s, it.escalations.at(-1)!.requestedBy)} />)]} />
      </div>
    );
  }
  const filtered = open.filter((i) => !product || i.product === product).sort(queueOrder);
  const visible = scope === 'mine' ? filtered.filter((i) => i.assigneeId === me.id || laneOf(i) === 'spot_check' || (laneOf(i) === 'second_approval' && me.role === 'lead')) : filtered;
  const lanes = ORDER.map((lane) => ({ key: lane, title: LANE_LABEL[lane], help: LANE_HELP[lane], items: visible.filter((i) => laneOf(i) === lane) }));
  return (
    <div className="stack loose">
      <PageHead title="Review queue" lede="Lanes set how much attention an item needs, and each lane is ordered by due date. Every item still gets a human review.">
        <Seg label="Whose items" value={scope} onChange={setScope} options={[['mine', 'Mine'], ['all', 'Everyone']]} />
        <select value={product} onChange={(e) => setProduct(e.target.value as Product | '')} style={{ width: 160 }} aria-label="Product">
          <option value="">All products</option>
          {(Object.keys(PRODUCT_LABEL) as Product[]).map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}
        </select>
      </PageHead>
      <StageStrip items={s.items} />
      <Swimlanes s={s} lanes={lanes} empty={'Nothing waiting. Switch to "Everyone" to see the whole team\'s queue.'}
        fields={[FIELDS.status(), FIELDS.due(), findings, FIELDS.round(), FIELDS.requester(s), FIELDS.assignee(s)]} />
    </div>
  );
}
