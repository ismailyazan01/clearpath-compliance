import { useState } from 'react';
import { visibleItems } from '../../../src/review/workflow.js';
import { addCalendarDays } from '../../../src/review/time.js';
import { normalizeForMatch } from '../../../src/util/text.js';
import { useStore } from '../store';
import { COLS, ItemTable } from '../components/ItemTable';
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
  const exp = (i: (typeof approved)[number]) => i.decisions.at(-1)?.expiresOn ?? '9999';
  const reReview = approved.filter((i) => i.reReview);
  const expired = approved.filter((i) => exp(i) <= today);
  const expiring = approved.filter((i) => exp(i) > today && exp(i) <= soon);
  const live = approved.filter((i) => i.launchedAt && exp(i) > today).sort((a, b) => (b.launchedAt ?? '').localeCompare(a.launchedAt ?? ''));
  const notLive = approved.filter((i) => !i.launchedAt && exp(i) > today);
  const liveCol = { head: 'Live since', cell: (i: (typeof approved)[number]) => <span className="small nowrap">{fmtDate(i.launchedAt)}</span> };
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div><h1>Live registry</h1><p className="muted">What is approved, what is running, and what needs re-review. Approvals expire; rate changes flag every item they affect.</p></div>
        <input type="search" style={{ maxWidth: 340 }} placeholder="Search approved copy, e.g. 8.99%" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search approved copy" />
      </div>
      <section className="card"><div className="card-head"><h2>Update required <span className="faint">({reReview.length})</span></h2></div>
        <ItemTable items={reReview} cols={[COLS.item(s), { head: 'Why', cell: (i) => <span className="small">{i.reReview?.reason}</span> }, { head: 'Update by', cell: (i) => <span className="small tone-warning nowrap">{fmtDate(i.reReview?.dueBy)}</span> }, liveCol]} empty="Nothing needs updating." /></section>
      <section className="card"><div className="card-head"><h2>Approval expired <span className="faint">({expired.length})</span></h2></div>
        <ItemTable items={expired} cols={[COLS.item(s), COLS.expires(), liveCol]} empty="No expired approvals." /></section>
      <section className="card"><div className="card-head"><h2>Expiring in the next 30 days <span className="faint">({expiring.length})</span></h2></div>
        <ItemTable items={expiring} cols={[COLS.item(s), COLS.expires(), liveCol]} empty="Nothing expiring soon." /></section>
      <section className="card"><div className="card-head"><h2>Live <span className="faint">({live.length})</span></h2></div>
        <ItemTable items={live.slice(0, 60)} cols={[COLS.item(s), COLS.status(), liveCol, COLS.expires()]} empty="Nothing marked live." /></section>
      <section className="card"><div className="card-head"><h2>Approved, not marked live <span className="faint">({notLive.length})</span></h2></div>
        <ItemTable items={notLive.slice(0, 60)} cols={[COLS.item(s), COLS.status(), COLS.expires()]} empty="None." /></section>
    </div>
  );
}
