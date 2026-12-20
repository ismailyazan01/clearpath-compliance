import { useState } from 'react';
import { trackerCsv } from '../../../src/review/export.js';
import { userById } from '../../../src/review/workflow.js';
import { useStore } from '../store';
import { href } from '../router';
import { download } from '../lib/download';
import { fmtDateTime, plural, todayIso } from '../lib/format';
import { PageHead, Person } from '../components/ui';
import { Icon } from '../components/icons';
import { FixedTable } from '../components/Table';

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function Audit() {
  const { s } = useStore();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [limit, setLimit] = useState(200);
  const types = [...new Set(s.events.map((e) => e.type))].sort();
  const needle = q.toLowerCase();
  const rows = s.events.filter((e) => (!type || e.type === type) && (!needle || `${e.itemId ?? ''} ${e.summary} ${userById(s, e.actorId).name}`.toLowerCase().includes(needle))).reverse();
  const exportLog = () => download(`clearpath-audit-log-${todayIso()}.csv`, ['at,actor,type,item,summary', ...s.events.map((e) => [e.at, userById(s, e.actorId).name, e.type, e.itemId ?? '', e.summary].map(csvCell).join(','))].join('\n') + '\n', 'text/csv');
  return (
    <div className="stack">
      <PageHead title="Audit log" lede="Every action, append-only, with who and when. The tracker export uses the old spreadsheet's columns, so the historical consistency audit can read it.">
        <button onClick={() => download(`clearpath-tracker-${todayIso()}.csv`, trackerCsv(s), 'text/csv')}>Export tracker as CSV</button>
        <button onClick={exportLog}>Export log as CSV</button>
      </PageHead>
      <div className="row">
        <span className="search-field"><Icon.Search /><input type="search" placeholder="Search item, person or text" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the log" /></span>
        <select style={{ width: 240 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Event type"><option value="">All event types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
        <span className="muted">{plural(rows.length, 'event')}</span>
      </div>
      <div className="panel">
      <FixedTable widths={[200, 170, 210, 120, undefined]}>
        <thead><tr><th>When</th><th>Who</th><th>Event</th><th>Item</th><th>Details</th></tr></thead>
        <tbody>{rows.slice(0, limit).map((e) => <tr key={e.id}><td className="nowrap muted">{fmtDateTime(e.at)}</td><td><Person user={userById(s, e.actorId)} /></td><td className="mono">{e.type}</td><td>{e.itemId && <a className="mono" href={href(`/item/${e.itemId}`)}>{e.itemId}</a>}</td><td>{e.summary}</td></tr>)}</tbody>
      </FixedTable>
      </div>
      {rows.length > limit && <div><button onClick={() => setLimit(limit + 500)}>Show more</button></div>}
    </div>
  );
}
