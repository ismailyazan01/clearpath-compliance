// Past decisions: the Excel-era history, imported from the tracker, searchable by compliance.
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react';
import { CHANNELS, type Channel, type Product } from '../../../src/types.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL } from '../../../src/review/model.js';
import { searchHistory, type HistoryOutcome, type HistoryQuery, type HistoryRecord } from '../../../src/review/history.js';
import { isCompliance, userById } from '../../../src/review/workflow.js';
import { currentRef, useStore } from '../store';
import { useHistory, importHistoryText } from '../historyStore';
import { href, query, replaceQuery } from '../router';
import { fmtDate, fmtDateTime, plural } from '../lib/format';
import { Crumbs, ErrorText, Lozenge, Note, PageHead, Panel, Seg, type Tone } from '../components/ui';
import { FixedTable } from '../components/Table';
import { Icon } from '../components/icons';

const OUTCOME: Record<HistoryOutcome, [string, Tone]> = {
  approved: ['Approved', 'success'], approved_with_conditions: ['Approved with conditions', 'success'], rejected: ['Rejected', 'removed'], withdrawn: ['Withdrawn', 'default'],
};
const PRODUCTS = Object.keys(PRODUCT_LABEL) as Product[];

export function Outcome({ o }: { o: HistoryOutcome }) {
  return <Lozenge tone={OUTCOME[o][1]}>{OUTCOME[o][0]}</Lozenge>;
}

export function historySegment(r: HistoryRecord): string {
  return [r.product && PRODUCT_LABEL[r.product], r.offerType && OFFER_LABEL[r.offerType], r.channel && `${CHANNEL_LABEL[r.channel]}${r.platform ? ` (${r.platform})` : ''}`, r.partner]
    .filter(Boolean).join(' · ') || 'Segment not recorded';
}

function Gate({ children }: { children: ReactNode }) {
  const { me } = useStore();
  if (!me) return null;
  if (!isCompliance(me) && me.role !== 'legal') return <p className="empty">Past decisions are open to compliance and legal.</p>;
  return <>{children}</>;
}

export function HistoryPage({ id }: { id?: string }) {
  return <Gate>{id ? <HistoryRecordPage id={id} /> : <Library />}</Gate>;
}

function Library() {
  const { s, me } = useStore();
  const { records, status, warning } = useHistory();
  const ref = currentRef();
  const qs = query();
  const [text, setText] = useState(qs.get('q') ?? '');
  const [product, setProduct] = useState<Product | ''>((qs.get('product') as Product) || '');
  const [channel, setChannel] = useState<Channel | ''>((qs.get('channel') as Channel) || '');
  const [outcome, setOutcome] = useState<'' | 'approved' | 'rejected' | 'withdrawn'>((qs.get('outcome') as 'approved') || '');
  const [reasonId, setReasonId] = useState(qs.get('reason') ?? '');
  const [limit, setLimit] = useState(50);
  const dq = useDeferredValue(text);
  useEffect(() => { replaceQuery('/history', { q: dq.trim() || undefined, product: product || undefined, channel: channel || undefined, outcome: outcome || undefined, reason: reasonId || undefined }); }, [dq, product, channel, outcome, reasonId]);
  const q: HistoryQuery = { text: dq, product: product || undefined, channel: channel || undefined, outcome: outcome || undefined, reasonId: reasonId || undefined };
  const { hits, counts } = searchHistory(records, q);
  const meta = s.history;
  const reasonTitle = (rid: string) => ref.reasons.find((r) => r.id === rid)?.title ?? rid;
  const used = new Set(records.flatMap((r) => r.reasons.map((x) => x.reasonId)));
  const filtered = !!(dq.trim() || product || channel || reasonId);
  const total = counts.approved + counts.rejected + counts.withdrawn;

  return (
    <div className="stack loose">
      <PageHead title="Past decisions"
        lede="Decisions from the Excel-and-email era, imported from the tracker with the reasons reviewers gave. Search what was approved or changed before, so similar wording gets a similar answer." />
      {status === 'loading' && <p className="muted">Loading the history…</p>}
      {status === 'missing' && <Note tone="warn">History was imported on {fmtDate(meta?.importedAt, { year: true })}, but its records aren't stored in this browser. A compliance lead can import the file again.</Note>}
      {status === 'empty' && <Note>No history imported yet. {me?.role === 'lead' ? 'Import a history file below.' : 'A compliance lead can import one.'}</Note>}
      {warning && <Note tone="warn">{warning}</Note>}
      {status === 'ready' && (
        <>
          <Note>Shown as recorded. Past approvals are not re-checked against the rules here: finding past approvals that broke a rule is the counsel-directed historical audit's job, and its results are privileged.</Note>
          <div className="row">
            <span className="search-field">
              <Icon.Search />
              <input type="search" placeholder='Search, e.g. lowest rate or "pre-approved"' value={text} onChange={(e) => { setText(e.target.value); setLimit(50); }} aria-label="Search past decisions" />
            </span>
            <select value={product} onChange={(e) => setProduct(e.target.value as Product | '')} style={{ width: 160 }} aria-label="Product"><option value="">All products</option>{PRODUCTS.map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}</select>
            <select value={channel} onChange={(e) => setChannel(e.target.value as Channel | '')} style={{ width: 170 }} aria-label="Channel"><option value="">All channels</option>{CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select>
            <select value={reasonId} onChange={(e) => setReasonId(e.target.value)} style={{ width: 260 }} aria-label="Reason reviewers gave">
              <option value="">Any reason</option>
              {ref.reasons.filter((r) => used.has(r.id)).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
            <Seg label="Outcome" value={outcome} onChange={setOutcome} options={[['', 'All'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrawn']]} />
          </div>
          <p className="history-summary" aria-live="polite">
            {filtered
              ? <><b>{plural(total, 'past decision')}</b> match: {counts.approved} approved, {counts.rejected} rejected{counts.withdrawn ? `, ${counts.withdrawn} withdrawn` : ''}{total ? ` (${Math.round((counts.approved / Math.max(1, counts.approved + counts.rejected)) * 100)}% of decided approved)` : ''}.</>
              : <>{plural(records.length, 'past decision')} in the history. Search or filter to see how similar items were decided.</>}
          </p>
          <FixedTable widths={[96, undefined, 112, 132, 204]} flexMin={320}>
            <thead><tr><th>Item</th><th>What it was, and what matched</th><th>Decided</th><th>Reviewer</th><th>Outcome</th></tr></thead>
            <tbody>
              {hits.slice(0, limit).map(({ record: r, snippet }) => (
                <tr key={r.id}>
                  <td><a className="mono" href={href(`/history/${encodeURIComponent(r.id)}`)}>{r.id}</a></td>
                  <td>
                    <div><a href={href(`/history/${encodeURIComponent(r.id)}`)}>{r.title}</a></div>
                    <div className="muted small">{historySegment(r)}</div>
                    {snippet && <div className="history-snippet">{snippet.field !== 'copy' && <span className="faint">{snippet.field === 'feedback' ? 'Reviewer email: ' : snippet.field === 'notes' ? 'Notes: ' : ''}</span>}{snippet.before}<mark>{snippet.match}</mark>{snippet.after}</div>}
                    {r.reasons.length > 0 && <div className="chips">{r.reasons.slice(0, 4).map((x) => <span key={x.reasonId} className="history-reason" title={`“${x.quote}”`}>{reasonTitle(x.reasonId)}</span>)}</div>}
                  </td>
                  <td className="nowrap">{fmtDate(r.decisionDate, { year: true })}</td>
                  <td>{r.reviewer ?? <span className="faint">-</span>}</td>
                  <td><Outcome o={r.outcome} /></td>
                </tr>
              ))}
            </tbody>
          </FixedTable>
          {hits.length === 0 && <p className="empty">No past decisions match.</p>}
          {hits.length > limit && <div><button onClick={() => setLimit(limit + 100)}>Show {Math.min(100, hits.length - limit)} more of {(hits.length - limit).toLocaleString('en-US')}</button></div>}
        </>
      )}
      {/* Below the library, in the same place whatever the status, so the import panel keeps its message after an import. */}
      <HistorySource />
      {me?.role === 'lead' && <ImportPanel />}
    </div>
  );
}

function HistorySource() {
  const { s } = useStore();
  const m = s.history;
  if (!m) return null;
  const by = m.importedBy === 'system' ? 'the demo' : userById(s, m.importedBy).name;
  return (
    <Panel title="Source" end={m.synthetic ? <Lozenge>Synthetic demo data</Lozenge> : undefined}>
      <dl className="details">
        <dt>History</dt><dd>{m.label}</dd>
        <dt>Decisions</dt><dd>{m.records.toLocaleString()}{m.from && m.to ? `, ${fmtDate(m.from, { year: true })} to ${fmtDate(m.to, { year: true })}` : ''}</dd>
        <dt>Imported</dt><dd>{fmtDateTime(m.importedAt)} by {by}</dd>
        <dt>From</dt><dd>{m.sources.map((x) => <div key={x.path}><span className="mono small">{x.path}</span> <span className="faint small">SHA-256 {x.sha256.slice(0, 12)}</span></div>)}</dd>
      </dl>
      <p className="small muted">The dashboard's Excel-era figures are computed from this history.</p>
    </Panel>
  );
}

function ImportPanel() {
  const { me } = useStore();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const input = useRef<HTMLInputElement>(null);
  if (!me) return null;
  const onFile = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    const r = await importHistoryText(await f.text(), me.id);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: `Imported ${r.count.toLocaleString()} past decisions from ${f.name}.` } : { ok: false, text: r.error });
    if (input.current) input.current.value = '';
  };
  return (
    <Panel title="Import history">
      <p className="muted" style={{ marginTop: -8 }}>
        Create the file from the Excel tracker, review emails and ad text with <code>npm run history</code>. It runs on your own machine with the same importer as the historical audit; nothing is uploaded.
        Importing replaces the current history and the dashboard's Excel-era figures.
      </p>
      <div className="row">
        <label className="button primary">
          <Icon.Plus />{busy ? 'Importing…' : 'Choose a history file'}
          <input ref={input} type="file" accept=".json,application/json" className="visually-hidden" aria-label="History file" disabled={busy} onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
      </div>
      {msg && (msg.ok ? <Note tone="good">{msg.text}</Note> : <ErrorText error={msg.text} />)}
    </Panel>
  );
}

function HistoryRecordPage({ id }: { id: string }) {
  const { me } = useStore();
  const { records, status } = useHistory();
  const ref = currentRef();
  const r = records.find((x) => x.id === id);
  if (!me) return null;
  if (status === 'loading') return <p className="muted">Loading the history…</p>;
  if (!r) return <p className="empty">No past decision {id} in the imported history.</p>;
  const reason = (rid: string) => ref.reasons.find((x) => x.id === rid);
  return (
    <div className="stack loose">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="stack" style={{ gap: 4 }}>
          <Crumbs crumbs={[['Past decisions', href('/history')], [r.id]]} />
          <div className="row"><span className="item-id" style={{ marginRight: 0 }}>{r.id}</span><Outcome o={r.outcome} /><span className="muted">Imported from the Excel tracker</span></div>
          <h1>{r.title}</h1>
          <div className="muted">{historySegment(r)}</div>
        </div>
      </div>
      <Note>Shown as recorded in the tracker and review emails. Not re-checked against the rules.</Note>
      <div className="split">
        <div className="stack loose">
          <Panel title="Ad text as decided">
            {r.copy ? <div className="copy">{r.copy}</div> : <p className="muted">The tracker had no ad text for this item.</p>}
          </Panel>
          {r.reasons.length > 0 && (
            <Panel title="Reasons reviewers gave" count={r.reasons.length}>
              <ul className="plain-list stack">
                {r.reasons.map((x) => (
                  <li key={x.reasonId}><b>{reason(x.reasonId)?.title ?? x.reasonId}</b> <span className="faint small">{x.reasonId}</span><div className="quote">“{x.quote}”</div><span className="small faint">From {x.source === 'notes' ? 'the tracker notes' : x.source}</span></li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title="Compliance emails" count={r.feedback.length}>
            {r.feedback.length === 0 ? <p className="muted">No compliance emails were linked to this item.</p> : (
              <div className="activity">
                {r.feedback.map((f, i) => (
                  <div key={i} className="activity-item">
                    <span className="avatar" style={{ width: 32, height: 32, background: '#626f86' }} aria-hidden>{f.from.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="by"><b>{f.from}</b><span>{f.date ? fmtDateTime(f.date) : ''}</span></div>
                      <div className="small muted">{f.subject}</div>
                      <div className="body">{f.text}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
        <aside className="side" aria-label="Details">
          <Panel>
            <dl className="details">
              <dt>Outcome</dt><dd><Outcome o={r.outcome} /> <span className="faint small">“{r.statusRaw}”</span></dd>
              <dt>Reviewer</dt><dd>{r.reviewer ?? '-'}</dd>
              <dt>Requester</dt><dd>{r.requester ?? '-'}</dd>
              <dt>Date in</dt><dd>{fmtDate(r.dateIn, { year: true }) || '-'}</dd>
              <dt>Decided</dt><dd>{fmtDate(r.decisionDate, { year: true }) || '-'}{r.decisionDate && !r.decisionDateFromTracker && <span className="faint small"> (date in; no decision date recorded)</span>}</dd>
              <dt>Rounds</dt><dd>{r.rounds ?? '-'}</dd>
              {r.expiresOn && <><dt>Expires</dt><dd>{fmtDate(r.expiresOn, { year: true })}</dd></>}
              <dt>Live</dt><dd>{{ live: 'Live', possibly_live: 'Possibly live', not_live: 'Not live', unknown: 'Not recorded' }[r.live]}</dd>
            </dl>
          </Panel>
          {r.notes && <Panel title="Tracker notes"><p className="pre">{r.notes}</p></Panel>}
          <Panel title="Where it came from"><p className="small"><span className="mono">{r.source.file}</span>{r.source.sheet ? `, sheet ${r.source.sheet}` : ''}{r.source.row ? `, row ${r.source.row}` : ''}{r.idGenerated ? '. The row had no ID, so one was generated.' : ''}</p></Panel>
        </aside>
      </div>
    </div>
  );
}

/** A finding's link into the history: judgment calls by their exact wording, blocking findings by the reason reviewers cite. */
export function pastQuery(f: { kind: string; criterionId?: string; featureId?: string; evidence: { quote: string }[] }, product: Product): HistoryQuery | undefined {
  const ref = currentRef();
  if (f.kind === 'advisory' && f.evidence[0]) return { text: `"${f.evidence[0].quote}"`, product };
  if (f.kind === 'blocking' && f.criterionId) {
    const reason = ref.reasons.find((r) => r.criteria?.includes(f.criterionId!));
    if (reason) return { reasonId: reason.id, product };
  }
  return undefined;
}

export function PastDecisionsLink({ f, product }: { f: Parameters<typeof pastQuery>[0]; product: Product }) {
  const { me } = useStore();
  const { records, status } = useHistory();
  if (!me || (!isCompliance(me) && me.role !== 'legal') || status !== 'ready') return null;
  const q = pastQuery(f, product);
  if (!q) return null;
  const { counts } = searchHistory(records, q);
  const n = counts.approved + counts.rejected + counts.withdrawn;
  if (!n) return <div className="small faint">No past decisions on this in the history.</div>;
  const params = new URLSearchParams({ ...(q.text ? { q: q.text } : {}), ...(q.reasonId ? { reason: q.reasonId } : {}), product });
  return (
    <div className="small">
      <a href={href(`/history?${params}`)}>{plural(n, 'past decision')}</a> <span className="muted">{q.reasonId ? 'where reviewers gave this reason' : 'with this wording'}: {counts.approved} approved, {counts.rejected} rejected</span>
    </div>
  );
}
