import { useState } from 'react';
import { trackerCsv } from '../../../src/review/export.js';
import { userById } from '../../../src/review/workflow.js';
import { useStore } from '../store';
import { href } from '../router';
import { download } from '../lib/download';
import { fmtDateTime } from '../lib/format';

export function Audit() {
  const { s } = useStore();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [limit, setLimit] = useState(200);
  const types = [...new Set(s.events.map((e) => e.type))].sort();
  const needle = q.toLowerCase();
  const rows = s.events.filter((e) => (!type || e.type === type) && (!needle || `${e.itemId ?? ''} ${e.summary} ${userById(s, e.actorId).name}`.toLowerCase().includes(needle))).reverse();
  const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Audit log</h1><p className="muted">Every action, append-only, with who and when. In production this lives in the database with write-once retention.</p></div>
        <div className="row">
          <button onClick={() => download(`clearpath-tracker-${new Date().toISOString().slice(0, 10)}.csv`, trackerCsv(s), 'text/csv')}>Export tracker (CSV)</button>
          <button onClick={() => download('clearpath-audit-log.csv', ['at,actor,type,item,summary', ...s.events.map((e) => [e.at, userById(s, e.actorId).name, e.type, e.itemId ?? '', e.summary].map(csvCell).join(','))].join('\n') + '\n', 'text/csv')}>Export log (CSV)</button>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: -8 }}>The tracker export uses the old spreadsheet's columns (ID, Date In, Requester, Channel, Product, Status, Final Copy, …), so the historical consistency audit can read it.</p>
      <div className="row">
        <input type="search" style={{ maxWidth: 360 }} placeholder="Search item, person or text" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the log" />
        <select style={{ width: 240 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Event type"><option value="">All event types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
        <span className="small muted">{rows.length} events</span>
      </div>
      <div className="card"><div className="tablewrap"><table className="t">
        <thead><tr><th>When</th><th>Who</th><th>Event</th><th>Item</th><th>Details</th></tr></thead>
        <tbody>{rows.slice(0, limit).map((e) => <tr key={e.id}><td className="small nowrap">{fmtDateTime(e.at)}</td><td className="small nowrap">{userById(s, e.actorId).name}</td><td className="small mono">{e.type}</td><td className="nowrap">{e.itemId && <a href={href(`/item/${e.itemId}`)}>{e.itemId}</a>}</td><td className="small">{e.summary}</td></tr>)}</tbody>
      </table></div></div>
      {rows.length > limit && <div><button onClick={() => setLimit(limit + 500)}>Show more</button></div>}
    </div>
  );
}
