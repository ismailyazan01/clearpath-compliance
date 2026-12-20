import { useDeferredValue, useState } from 'react';
import type { Product } from '../../../src/types.js';
import { PRODUCT_LABEL, STATUS_LABEL, type Status } from '../../../src/review/model.js';
import { visibleItems } from '../../../src/review/workflow.js';
import { normalizeForMatch } from '../../../src/util/text.js';
import { useStore } from '../store';
import { query } from '../router';
import { CardRow, FIELDS, lastActivity } from '../components/ItemCards';
import { PageHead } from '../components/ui';
import { Icon } from '../components/icons';
import { plural } from '../lib/format';

export function AllItems() {
  const { s, me } = useStore();
  const [q, setQ] = useState(query().get('q') ?? '');
  const [status, setStatus] = useState<Status | ''>('');
  const [product, setProduct] = useState<Product | ''>('');
  const dq = useDeferredValue(q);
  if (!me) return null;
  const needle = normalizeForMatch(dq);
  const items = visibleItems(s, me)
    .filter((i) => (!status || i.status === status) && (!product || i.product === product))
    .filter((i) => !needle || normalizeForMatch(`${i.id} ${i.title} ${i.versions.map((v) => v.copy).join(' ')} ${i.draft?.copy ?? ''}`).includes(needle))
    .sort((a, b) => lastActivity(s, b).localeCompare(lastActivity(s, a)));
  return (
    <div className="stack loose">
      <PageHead title="All items" lede="Search IDs, titles and the text of every version, for example every ad that quotes a rate. Latest activity first." />
      <div className="row">
        <span className="search-field">
          <Icon.Search />
          <input type="search" placeholder='Search, e.g. "8.99%" or "debt-free"' value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </span>
        <select value={status} onChange={(e) => setStatus(e.target.value as Status | '')} style={{ width: 220 }} aria-label="Status"><option value="">Any status</option>{(Object.keys(STATUS_LABEL) as Status[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}</select>
        <select value={product} onChange={(e) => setProduct(e.target.value as Product | '')} style={{ width: 160 }} aria-label="Product"><option value="">All products</option>{(Object.keys(PRODUCT_LABEL) as Product[]).map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}</select>
        <span className="muted">{plural(items.length, 'item')}</span>
      </div>
      <CardRow key={`${dq}|${status}|${product}`} s={s} label="Items" items={items} step={50} empty="No items match"
        fields={[FIELDS.status(), FIELDS.round(), FIELDS.requester(s), FIELDS.assignee(s), FIELDS.updated(s), FIELDS.expires()]} />
    </div>
  );
}
