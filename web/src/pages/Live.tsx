import { useState } from 'react';
import type { Submission } from '../../../src/review/model.js';
import { visibleItems } from '../../../src/review/workflow.js';
import { addCalendarDays } from '../../../src/review/time.js';
import { normalizeForMatch } from '../../../src/util/text.js';
import { useStore } from '../store';
import { CardRow, FIELDS } from '../components/ItemCards';
import { PageHead, SectionHead } from '../components/ui';
import { Icon } from '../components/icons';
import { fmtDate, todayIso } from '../lib/format';

export function Live() {
  const { s, me } = useStore();
  const [q, setQ] = useState('');
  if (!me) return null;
  const today = todayIso();
  const soon = addCalendarDays(today, 30);
  const needle = normalizeForMatch(q);
  const approved = visibleItems(s, me).filter((i) => i.status === 'approved' || i.status === 'approved_with_conditions')
    .filter((i) => !needle || normalizeForMatch(`${i.id} ${i.title} ${i.versions.find((v) => v.n === i.decisions.at(-1)?.version)?.copy ?? ''}`).includes(needle));
  const exp = (i: Submission) => i.decisions.at(-1)?.expiresOn ?? '9999';
  const reReview = approved.filter((i) => i.reReview);
  const expired = approved.filter((i) => exp(i) <= today);
  const expiring = approved.filter((i) => exp(i) > today && exp(i) <= soon).sort((a, b) => exp(a).localeCompare(exp(b)));
  const live = approved.filter((i) => i.launchedAt && exp(i) > today).sort((a, b) => (b.launchedAt ?? '').localeCompare(a.launchedAt ?? ''));
  const notLive = approved.filter((i) => !i.launchedAt && exp(i) > today);
  const liveSince = FIELDS.date('Live since', (i) => i.launchedAt);
  return (
    <div className="stack sections">
      <PageHead title={me.role === 'requester' || me.role === 'affiliate_manager' || me.role === 'partner' ? 'Live and expiring' : 'Live registry'} lede="What is approved, what is running, and what needs another review. Approvals expire, and a rate change flags every item it affects.">
        <span className="search-field" style={{ width: 300 }}>
          <Icon.Search />
          <input type="search" placeholder="Search approved copy, e.g. 8.99%" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search approved copy" />
        </span>
      </PageHead>
      <section><SectionHead title="Update required" count={reReview.length} />
        <CardRow s={s} label="Update required" items={reReview} empty="Nothing needs updating" fields={[FIELDS.status(), FIELDS.text('Why', (i) => i.reReview?.reason), FIELDS.text('Update by', (i) => <span className="warn nowrap">{fmtDate(i.reReview?.dueBy)}</span>), liveSince, FIELDS.expires()]} /></section>
      <section><SectionHead title="Approval expired" count={expired.length} />
        <CardRow s={s} label="Approval expired" items={expired} empty="No expired approvals" fields={[FIELDS.status(), liveSince, FIELDS.expires()]} /></section>
      <section><SectionHead title="Expiring in the next 30 days" count={expiring.length} />
        <CardRow s={s} label="Expiring in the next 30 days" items={expiring} empty="Nothing expiring soon" fields={[FIELDS.status(), liveSince, FIELDS.expires()]} /></section>
      <section><SectionHead title="Live" count={live.length} />
        <CardRow s={s} label="Live" items={live} step={40} empty="Nothing marked live" fields={[FIELDS.status(), FIELDS.round(), FIELDS.live(), FIELDS.expires()]} /></section>
      <section><SectionHead title="Approved, not marked live" count={notLive.length} />
        <CardRow s={s} label="Approved, not marked live" items={notLive} step={40} empty="None" fields={[FIELDS.status(), FIELDS.round(), FIELDS.live(), FIELDS.expires()]} /></section>
    </div>
  );
}
