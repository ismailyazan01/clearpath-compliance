import { useDeferredValue, useState } from 'react';
import type { Product } from '../../../src/types.js';
import { PRODUCT_LABEL, STATUS_LABEL, type Status } from '../../../src/review/model.js';
import { visibleItems } from '../../../src/review/workflow.js';
import { normalizeForMatch } from '../../../src/util/text.js';
import { useStore } from '../store';
import { query } from '../router';
import { COLS, ItemTable, lastActivity } from '../components/ItemTable';

export function AllItems() {
  const { s, me } = useStore();
  const [q, setQ] = useState(query().get('q') ?? '');
  const [status, setStatus] = useState<Status | ''>('');
  const [product, setProduct] = useState<Product | ''>('');
  const [limit, setLimit] = useState(100);
  const dq = useDeferredValue(q);
  if (!me) return null;
  const needle = normalizeForMatch(dq);
  const items = visibleItems(s, me)
    .filter((i) => (!status || i.status === status) && (!product || i.product === product))
    .filter((i) => !needle || normalizeForMatch(`${i.id} ${i.title} ${i.versions.map((v) => v.copy).join(' ')} ${i.draft?.copy ?? ''}`).includes(needle))
    .sort((a, b) => lastActivity(s, b).localeCompare(lastActivity(s, a)));
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>All items</h1><p className="muted">Search IDs, titles and the text of every version: for example, every ad that mentions a rate.</p></div>
      </div>
      <div className="row">
        <input type="search" style={{ maxWidth: 380 }} placeholder='Search, e.g. "8.99%" or "debt-free"' value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <select value={status} onChange={(e) => setStatus(e.target.value as Status | '')} style={{ width: 200 }} aria-label="Status"><option value="">Any status</option>{(Object.keys(STATUS_LABEL) as Status[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}</select>
        <select value={product} onChange={(e) => setProduct(e.target.value as Product | '')} style={{ width: 170 }} aria-label="Product"><option value="">All products</option>{(Object.keys(PRODUCT_LABEL) as Product[]).map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}</select>
        <span className="small muted">{items.length} items</span>
      </div>
      <div className="card"><ItemTable items={items.slice(0, limit)} cols={[COLS.item(s), COLS.status(), COLS.round(), COLS.requester(s), COLS.assignee(s), COLS.updated(s)]} empty="No items match." /></div>
      {items.length > limit && <div><button onClick={() => setLimit(limit + 200)}>Show more</button></div>}
    </div>
  );
}
