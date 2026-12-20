import { useState } from 'react';
import type { Product } from '../../../src/types.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL } from '../../../src/review/model.js';
import { rateChangeImpact, type RateChangeInput } from '../../../src/review/impact.js';
import { publishRateChange, updateSettings, userById } from '../../../src/review/workflow.js';
import { rateSheetAt } from '../../../src/reference/lookup.js';
import { addCalendarDays } from '../../../src/review/time.js';
import { act, currentRef, useStore } from '../store';
import { HUMAN_CHECKS } from '../data';
import { href } from '../router';
import { fmtDate, pct, todayIso } from '../lib/format';
import { ErrorText, Notice, Tabs } from '../components/ui';

type Tab = 'checklist' | 'disclosures' | 'rates' | 'templates' | 'settings';

export function Rules() {
  const { me } = useStore();
  const [tab, setTab] = useState<Tab>('checklist');
  const tabs: [Tab, string][] = [['checklist', 'Checklist'], ['disclosures', 'Disclosure library'], ['rates', 'Rate sheets'], ['templates', 'Templates']];
  if (me?.role === 'lead') tabs.push(['settings', 'Settings']);
  return (
    <div className="stack">
      <div className="page-head"><div><h1>Rules</h1><p className="muted">The checklist, disclosures and rate sheets are data, versioned by effective date. Every pre-check and approval records the version it used.</p></div></div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'checklist' && <Checklist />}
      {tab === 'disclosures' && <Disclosures />}
      {tab === 'rates' && <RateSheets />}
      {tab === 'templates' && <TemplatesTab />}
      {tab === 'settings' && <Settings />}
    </div>
  );
}

function applies(a: { products?: string[]; offerTypes?: string[]; channels?: string[] }) {
  const parts = [
    a.products?.map((p) => PRODUCT_LABEL[p as Product]).join(', '),
    a.offerTypes?.map((o) => OFFER_LABEL[o as 'product']).join(', '),
    a.channels?.map((c) => CHANNEL_LABEL[c as 'email']).join(', '),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'All items';
}

function Checklist() {
  const ref = currentRef();
  return (
    <div className="stack">
      <Notice>Each checklist item is sorted by how it is checked. <b>Automated</b> items are deterministic rules that block submission until fixed or explained. <b>Assisted</b> items flag wording reviewers decide case by case (advisory only). <b>Human</b> items are ticked by the reviewer on every item. Nothing automated can approve an item.</Notice>
      <div className="card"><div className="card-head"><h2>Automated <span className="faint">({ref.criteria.length})</span></h2><span className="small muted">blocking</span></div>
        <div className="tablewrap"><table className="t"><thead><tr><th>ID</th><th>Rule</th><th>Applies to</th><th>Since</th><th>Source</th></tr></thead>
          <tbody>{ref.criteria.map((c) => <tr key={c.id}><td><b>{c.id}</b></td><td>{c.title}</td><td className="small">{applies(c.appliesTo)}</td><td className="small nowrap">{fmtDate(c.effectiveFrom)}</td><td className="small muted">{c.citation}</td></tr>)}</tbody></table></div></div>
      <div className="card"><div className="card-head"><h2>Assisted <span className="faint">({ref.judgmentFeatures.length})</span></h2><span className="small muted">advisory: shows team history, never blocks</span></div>
        <table className="t"><thead><tr><th>ID</th><th>Wording flagged</th></tr></thead><tbody>{ref.judgmentFeatures.map((f) => <tr key={f.id}><td><b>{f.id}</b></td><td>{f.title}</td></tr>)}</tbody></table></div>
      <div className="card"><div className="card-head"><h2>Human <span className="faint">({HUMAN_CHECKS.length})</span></h2><span className="small muted">ticked by the reviewer before approval</span></div>
        <table className="t"><thead><tr><th>ID</th><th>Check</th><th>Applies to</th><th>Source</th></tr></thead><tbody>{HUMAN_CHECKS.map((h) => <tr key={h.id}><td><b>{h.id}</b></td><td>{h.title}</td><td className="small">{applies(h.appliesTo)}</td><td className="small muted">{h.citation}</td></tr>)}</tbody></table></div>
      <p className="small muted">Reference data <span className="mono">{ref.version}</span> · SHA-256 <span className="mono">{ref.sha256.slice(0, 16)}…</span>. Illustrative rules for a fictional company; not legal advice.</p>
    </div>
  );
}

function Disclosures() {
  const ref = currentRef();
  const [copied, setCopied] = useState<string>();
  const today = todayIso();
  return (
    <div className="card"><div className="tablewrap"><table className="t"><thead><tr><th>Disclosure</th><th>Version</th><th>Text</th><th>In effect</th><th /></tr></thead>
      <tbody>{ref.disclosures.map((d) => {
        const live = today >= d.effectiveFrom && (!d.effectiveTo || today < d.effectiveTo);
        return (
          <tr key={`${d.id}-${d.version}`}>
            <td><b>{d.id}</b><div className="small muted">{d.category.replace(/_/g, ' ')}</div></td><td>v{d.version}</td><td>{d.text}</td>
            <td className="small nowrap">{fmtDate(d.effectiveFrom)} – {d.effectiveTo ? fmtDate(d.effectiveTo) : 'now'} {live ? <span className="pill good">✓ Current</span> : <span className="pill neutral">Retired</span>}</td>
            <td>{live && <button className="sm" onClick={() => { void navigator.clipboard?.writeText(d.text); setCopied(`${d.id}-${d.version}`); }}>{copied === `${d.id}-${d.version}` ? 'Copied' : 'Copy'}</button>}</td>
          </tr>
        );
      })}</tbody></table></div></div>
  );
}

function RateSheets() {
  const { s, me } = useStore();
  const ref = currentRef();
  const today = todayIso();
  const [form, setForm] = useState<RateChangeInput>(() => {
    const cur = rateSheetAt(ref, 'personal_loan', today)!;
    return { product: 'personal_loan', effectiveFrom: addCalendarDays(today, 30), aprMin: Math.round((cur.aprMin! + 0.5) * 100) / 100, aprMax: cur.aprMax! };
  });
  const [preview, setPreview] = useState(false);
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const impact = preview ? rateChangeImpact(s, ref, form, today) : undefined;
  const setProduct = (p: Product) => {
    const cur = rateSheetAt(ref, p, today);
    setForm({ product: p, effectiveFrom: form.effectiveFrom, aprMin: cur?.aprMin ?? 0, aprMax: cur?.aprMax ?? 0, introApr: cur?.introApr, introMonths: cur?.introMonths, annualFee: cur?.annualFee });
    setPreview(false);
  };
  const numIn = (k: keyof RateChangeInput, label: string, step = '0.01') => (
    <label className="field"><span>{label}</span><input type="number" step={step} value={(form[k] as number | undefined) ?? ''} onChange={(e) => { setForm({ ...form, [k]: e.target.value === '' ? undefined : Number(e.target.value) }); setPreview(false); }} /></label>
  );
  return (
    <div className="stack">
      <div className="card"><div className="tablewrap"><table className="t"><thead><tr><th>Product</th><th>Effective</th><th>APR range</th><th>Intro offer</th><th>Annual fee</th><th /></tr></thead>
        <tbody>{[...ref.rateSheets].sort((a, b) => a.product.localeCompare(b.product) || b.effectiveFrom.localeCompare(a.effectiveFrom)).map((r) => {
          const cur = today >= r.effectiveFrom && (!r.effectiveTo || today < r.effectiveTo);
          const future = today < r.effectiveFrom;
          return <tr key={`${r.product}-${r.effectiveFrom}`}><td>{PRODUCT_LABEL[r.product]}</td><td className="small nowrap">{fmtDate(r.effectiveFrom)} – {r.effectiveTo ? fmtDate(r.effectiveTo) : 'open'}</td><td>{r.aprMin}% – {r.aprMax}% APR</td><td>{r.introMonths !== undefined ? `${r.introApr}% for ${r.introMonths} months` : '-'}</td><td>{r.annualFee !== undefined ? `$${r.annualFee}` : '-'}</td><td>{cur ? <span className="pill good">✓ Current</span> : future ? <span className="pill blue">Scheduled</span> : <span className="pill neutral">Past</span>}</td></tr>;
        })}</tbody></table></div></div>

      {me?.role === 'lead' ? (
        <div className="card pad stack">
          <h2>Schedule a rate change</h2>
          <p className="small muted">Before publishing, see every approved item and template whose text will no longer match on the effective date. Publishing flags them for an update and tells their requesters.</p>
          <div className="fields" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <label className="field"><span>Product</span><select value={form.product} onChange={(e) => setProduct(e.target.value as Product)}>{(['personal_loan', 'credit_card'] as Product[]).map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}</select></label>
            <label className="field"><span>Effective from</span><input type="date" value={form.effectiveFrom} min={addCalendarDays(today, 1)} onChange={(e) => { setForm({ ...form, effectiveFrom: e.target.value }); setPreview(false); }} /></label>
            {numIn('aprMin', 'Minimum APR %')}
            {numIn('aprMax', 'Maximum APR %')}
            {form.product === 'credit_card' && <>{numIn('introApr', 'Intro APR %')}{numIn('introMonths', 'Intro months', '1')}{numIn('annualFee', 'Annual fee $', '1')}</>}
          </div>
          <div className="row"><button onClick={() => { setPreview(true); setDone(undefined); }}>Preview impact</button></div>
          {impact && impact.problems.length > 0 && <ErrorText error={impact.problems.join(' ')} />}
          {impact && impact.problems.length === 0 && (
            <div className="stack">
              <Notice tone={impact.items.length || impact.templates.length ? 'warning' : 'good'}>
                {impact.items.length} approved item{impact.items.length === 1 ? '' : 's'} ({impact.items.filter((i) => i.live).length} live) and {impact.templates.length} template{impact.templates.length === 1 ? '' : 's'} will be out of date on {fmtDate(form.effectiveFrom)}.
              </Notice>
              {impact.items.length > 0 && (
                <div className="tablewrap"><table className="t"><thead><tr><th>Item</th><th>Live</th><th>Requester</th><th>What no longer matches</th></tr></thead>
                  <tbody>{impact.items.slice(0, all ? impact.items.length : 20).map((r) => <tr key={r.itemId}><td><a href={href(`/item/${r.itemId}`)}><b>{r.itemId}</b></a> {r.title}</td><td>{r.live ? <span className="pill good">Live</span> : <span className="faint small">approved</span>}</td><td className="small">{userById(s, r.requesterId).name}</td><td className="small">{r.evidence[0] ? `“${r.evidence[0].quote}”: ` : ''}{r.message}</td></tr>)}</tbody></table></div>
              )}
              {impact.items.length > 20 && !all && <div><button className="ghost sm" onClick={() => setAll(true)}>Show all {impact.items.length}</button></div>}
              {impact.templates.map((t) => <div key={t.templateId} className="small">Template <b>{t.templateId}</b> {t.name}: {t.message}</div>)}
              <ErrorText error={error} />
              <div><button className="primary" onClick={() => { const r = act((st, c) => publishRateChange(st, c, me.id, form)); if (r.ok) { setDone(`Published ${r.value.id}: ${r.value.affectedItems.length} items flagged for update, ${r.value.staleTemplates.length} templates marked out of date.`); setPreview(false); setError(undefined); } else setError(r.error); }}>Publish rate change</button></div>
            </div>
          )}
          {done && <Notice tone="good">{done} <a href={href('/live')}>See the live registry</a></Notice>}
        </div>
      ) : <Notice>Only a compliance lead can schedule rate changes.</Notice>}
      {s.rateChanges.length > 0 && (
        <div className="card pad"><h3>Published in this tool</h3>{s.rateChanges.map((c) => <div key={c.id} className="small">{c.id} by {userById(s, c.publishedBy).name} on {fmtDate(c.publishedAt)}: {c.affectedItems.length} items, {c.staleTemplates.length} templates flagged.</div>)}</div>
      )}
    </div>
  );
}

function TemplatesTab() {
  const { s } = useStore();
  return (
    <div className="card"><table className="t"><thead><tr><th>Template</th><th>Segment</th><th>Approved</th><th>Status</th></tr></thead>
      <tbody>{s.templates.map((t) => <tr key={t.id}><td><b>{t.id}</b> {t.name}<details><summary className="small">Text</summary><div className="copybox small">{t.body}</div></details></td><td className="small">{PRODUCT_LABEL[t.product]} · {OFFER_LABEL[t.offerType]} · {CHANNEL_LABEL[t.channel]}</td><td className="small">{userById(s, t.approvedBy).name}, {fmtDate(t.approvedAt)}</td><td>{t.status === 'active' ? <span className="pill good">✓ Active</span> : <span className="pill neutral" title={t.staleReason}>Out of date</span>}</td></tr>)}</tbody></table></div>
  );
}

function Settings() {
  const { s, me } = useStore();
  const [x, setX] = useState(s.settings);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  if (!me) return null;
  return (
    <div className="card pad stack" style={{ maxWidth: 640 }}>
      <label className="field"><span>Review SLA (business days per round)</span><input type="number" min={1} max={15} value={x.slaBusinessDaysPerRound} onChange={(e) => setX({ ...x, slaBusinessDaysPerRound: Number(e.target.value) })} /></label>
      <label className="field"><span>Spot-check rate for template approvals <span className="hint">currently {pct(s.settings.spotCheckRate)}</span></span><input type="number" min={0} max={100} value={Math.round(x.spotCheckRate * 100)} onChange={(e) => setX({ ...x, spotCheckRate: Number(e.target.value) / 100 })} /></label>
      <label className="field"><span>Judgment calls shown before “show more”</span><input type="number" min={1} max={10} value={x.advisoryCap} onChange={(e) => setX({ ...x, advisoryCap: Number(e.target.value) })} /></label>
      <label className="check"><input type="checkbox" checked={x.autoApproveTemplateMatches} onChange={(e) => setX({ ...x, autoApproveTemplateMatches: e.target.checked })} /><span>Approve exact template matches automatically (otherwise they go to the fast lane)</span></label>
      {msg && (msg.ok ? <Notice tone="good">{msg.text}</Notice> : <ErrorText error={msg.text} />)}
      <div><button className="primary" onClick={() => { const r = act((st, c) => updateSettings(st, c, me.id, x)); setMsg(r.ok ? { ok: true, text: 'Saved. The change is in the audit log.' } : { ok: false, text: r.error }); }}>Save settings</button></div>
    </div>
  );
}
