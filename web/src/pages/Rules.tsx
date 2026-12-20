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
import { fmtDate, pct, plural, todayIso } from '../lib/format';
import { ErrorText, Lozenge, Note, PageHead, SectionHead, Tabs } from '../components/ui';
import { FixedTable } from '../components/Table';

type Tab = 'checklist' | 'disclosures' | 'rates' | 'templates' | 'settings';

/** Dates in the rules carry their year: they span several and are read as a record. */
const day = (iso?: string) => fmtDate(iso, { year: true });
const range = (from: string, to?: string, open = 'now') => `${day(from)} to ${to ? day(to) : open}`;

export function Rules() {
  const { me } = useStore();
  const [tab, setTab] = useState<Tab>('checklist');
  const tabs: [Tab, string][] = [['checklist', 'Checklist'], ['disclosures', 'Disclosure library'], ['rates', 'Rate sheets'], ['templates', 'Templates']];
  if (me?.role === 'lead') tabs.push(['settings', 'Settings']);
  return (
    <div>
      <PageHead title="Rules" lede="The checklist, disclosures and rate sheets are data, versioned by effective date. Every pre-check and approval records the version it used." />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="panel">
        {tab === 'checklist' && <Checklist />}
        {tab === 'disclosures' && <Disclosures />}
        {tab === 'rates' && <RateSheets />}
        {tab === 'templates' && <TemplatesTab />}
        {tab === 'settings' && <Settings />}
      </div>
    </div>
  );
}

function applies(a: { products?: string[]; offerTypes?: string[]; channels?: string[] }) {
  const parts = [
    a.products?.map((p) => PRODUCT_LABEL[p as Product]).join(', '),
    a.offerTypes?.map((o) => OFFER_LABEL[o as 'product']).join(', '),
    a.channels?.map((c) => CHANNEL_LABEL[c as 'email']).join(', '),
  ].filter(Boolean);
  return parts.length ? parts.join('; ') : 'All items';
}

function Checklist() {
  const ref = currentRef();
  return (
    <div className="stack sections">
      <p className="muted" style={{ maxWidth: 760 }}>Each checklist item is sorted by how it is checked. Automated items are deterministic rules that block submission until fixed or explained. Assisted items flag wording reviewers decide case by case, and never block. Human items are ticked by the reviewer on every item. Nothing automated can approve an item.</p>
      <section><SectionHead title="Automated" count={ref.criteria.length}>Blocking</SectionHead>
        <FixedTable widths={[96, undefined, 280, 130, 260]}>
          <thead><tr><th>ID</th><th>Rule</th><th>Applies to</th><th>Since</th><th>Source</th></tr></thead>
          <tbody>{ref.criteria.map((c) => <tr key={c.id}><td className="rule">{c.id}</td><td>{c.title}</td><td className="muted">{applies(c.appliesTo)}</td><td className="nowrap">{day(c.effectiveFrom)}</td><td className="muted">{c.citation}</td></tr>)}</tbody></FixedTable></section>
      <section><SectionHead title="Assisted" count={ref.judgmentFeatures.length}>Advisory; shows team history, never blocks</SectionHead>
        <FixedTable widths={[160, undefined]}>
          <thead><tr><th>ID</th><th>Wording flagged</th></tr></thead><tbody>{ref.judgmentFeatures.map((f) => <tr key={f.id}><td className="rule">{f.id}</td><td>{f.title}</td></tr>)}</tbody></FixedTable></section>
      <section><SectionHead title="Human" count={HUMAN_CHECKS.length}>Ticked by the reviewer before approval</SectionHead>
        <FixedTable widths={[150, undefined, 280, 260]}>
          <thead><tr><th>ID</th><th>Check</th><th>Applies to</th><th>Source</th></tr></thead><tbody>{HUMAN_CHECKS.map((h) => <tr key={h.id}><td className="rule">{h.id}</td><td>{h.title}</td><td className="muted">{applies(h.appliesTo)}</td><td className="muted">{h.citation}</td></tr>)}</tbody></FixedTable></section>
      <p className="small faint">Reference data <span className="mono">{ref.version}</span>, SHA-256 <span className="mono">{ref.sha256.slice(0, 16)}</span>. Illustrative rules for a fictional company, not legal advice.</p>
    </div>
  );
}

function Disclosures() {
  const ref = currentRef();
  const [copied, setCopied] = useState<string>();
  const today = todayIso();
  return (
    <FixedTable widths={[200, 80, undefined, 250, 90]}>
      <thead><tr><th>Disclosure</th><th>Version</th><th>Text</th><th>In effect</th><th /></tr></thead>
      <tbody>{ref.disclosures.map((d) => {
        const live = today >= d.effectiveFrom && (!d.effectiveTo || today < d.effectiveTo);
        const k = `${d.id}-${d.version}`;
        return (
          <tr key={k}>
            <td><div className="rule">{d.id}</div><div className="small faint">{d.category.replace(/_/g, ' ')}</div></td><td>v{d.version}</td><td>{d.text}</td>
            <td><div>{range(d.effectiveFrom, d.effectiveTo)}</div><div style={{ marginTop: 4 }}><Lozenge tone={live ? 'success' : 'default'}>{live ? 'Current' : 'Retired'}</Lozenge></div></td>
            <td className="right">{live && <button onClick={() => { void navigator.clipboard?.writeText(d.text); setCopied(k); }}>{copied === k ? 'Copied' : 'Copy'}</button>}</td>
          </tr>
        );
      })}</tbody></FixedTable>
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
  const sheets = [...ref.rateSheets].sort((a, b) => a.product.localeCompare(b.product) || b.effectiveFrom.localeCompare(a.effectiveFrom));
  const publish = () => {
    const r = act((st, c) => publishRateChange(st, c, me!.id, form));
    if (r.ok) { setDone(`Published ${r.value.id}: ${plural(r.value.affectedItems.length, 'item')} flagged for an update, ${plural(r.value.staleTemplates.length, 'template')} marked out of date.`); setPreview(false); setError(undefined); } else setError(r.error);
  };
  return (
    <div className="stack sections">
      <FixedTable widths={[160, 280, undefined, 200, 120, 120]}>
        <thead><tr><th>Product</th><th>Effective</th><th>APR range</th><th>Intro offer</th><th>Annual fee</th><th>Status</th></tr></thead>
        <tbody>{sheets.map((r) => {
          const cur = today >= r.effectiveFrom && (!r.effectiveTo || today < r.effectiveTo);
          const future = today < r.effectiveFrom;
          return (
            <tr key={`${r.product}-${r.effectiveFrom}`}>
              <td>{PRODUCT_LABEL[r.product]}</td><td className="nowrap">{range(r.effectiveFrom, r.effectiveTo, 'open')}</td><td>{r.aprMin}% to {r.aprMax}% APR</td>
              <td>{r.introMonths !== undefined ? `${r.introApr}% for ${r.introMonths} months` : <span className="faint">-</span>}</td><td>{r.annualFee !== undefined ? `$${r.annualFee}` : <span className="faint">-</span>}</td>
              <td>{cur ? <Lozenge tone="success">Current</Lozenge> : future ? <Lozenge tone="inprogress">Scheduled</Lozenge> : <Lozenge>Past</Lozenge>}</td>
            </tr>
          );
        })}</tbody></FixedTable>

      {me?.role === 'lead' ? (
        <section className="stack" style={{ maxWidth: 960 }}>
          <h2>Schedule a rate change</h2>
          <p className="muted">Before publishing, see every approved item and template whose text will no longer match on the effective date. Publishing flags them for an update and tells their requesters.</p>
          <div className="fields" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <label className="field"><span>Product</span><select value={form.product} onChange={(e) => setProduct(e.target.value as Product)}>{(['personal_loan', 'credit_card'] as Product[]).map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}</select></label>
            <label className="field"><span>Effective from</span><input type="date" value={form.effectiveFrom} min={addCalendarDays(today, 1)} onChange={(e) => { setForm({ ...form, effectiveFrom: e.target.value }); setPreview(false); }} /></label>
            {numIn('aprMin', 'Minimum APR %')}
            {numIn('aprMax', 'Maximum APR %')}
            {form.product === 'credit_card' && <>{numIn('introApr', 'Intro APR %')}{numIn('introMonths', 'Intro months', '1')}{numIn('annualFee', 'Annual fee $', '1')}</>}
          </div>
          <div><button onClick={() => { setPreview(true); setDone(undefined); }}>Preview impact</button></div>
          {impact && impact.problems.length > 0 && <ErrorText error={impact.problems.join(' ')} />}
          {impact && impact.problems.length === 0 && (
            <div className="stack">
              <Note tone={impact.items.length || impact.templates.length ? 'warn' : 'good'}>
                <span className="impact">{plural(impact.items.length, 'approved item')} ({impact.items.filter((i) => i.live).length} live) and {plural(impact.templates.length, 'template')} will be out of date on {day(form.effectiveFrom)}.</span>
              </Note>
              {impact.items.length > 0 && (
                <FixedTable widths={[300, 90, 150, undefined]}>
                  <thead><tr><th>Item</th><th>Live</th><th>Requester</th><th>What no longer matches</th></tr></thead>
                  <tbody>{impact.items.slice(0, all ? impact.items.length : 20).map((r) => <tr key={r.itemId}><td><a className="item-id" href={href(`/item/${r.itemId}`)}>{r.itemId}</a>{r.title}</td><td>{r.live ? 'Live' : <span className="faint">Not live</span>}</td><td>{userById(s, r.requesterId).name}</td><td>{r.evidence[0] && <q>{r.evidence[0].quote}</q>} <span className="muted">{r.message}</span></td></tr>)}</tbody></FixedTable>
              )}
              {impact.items.length > 20 && !all && <div><button className="link" onClick={() => setAll(true)}>Show all {impact.items.length}</button></div>}
              {impact.templates.length > 0 && <ul className="plain-list">{impact.templates.map((t) => <li key={t.templateId}>Template <span className="mono">{t.templateId}</span> {t.name}: <span className="muted">{t.message}</span></li>)}</ul>}
              <ErrorText error={error} />
              <div><button className="primary" onClick={publish}>Publish rate change</button></div>
            </div>
          )}
          {done && <Note tone="good">{done} <a href={href('/live')}>See the live registry</a></Note>}
        </section>
      ) : <p className="muted">Only a compliance lead can schedule rate changes.</p>}
      {s.rateChanges.length > 0 && (
        <section className="stack"><h2>Published here</h2><ul className="plain-list">{s.rateChanges.map((c) => <li key={c.id}><span className="mono">{c.id}</span> by {userById(s, c.publishedBy).name} on {day(c.publishedAt)}: {plural(c.affectedItems.length, 'item')} and {plural(c.staleTemplates.length, 'template')} flagged</li>)}</ul></section>
      )}
    </div>
  );
}

function TemplatesTab() {
  const { s } = useStore();
  return (
    <FixedTable widths={[undefined, 300, 220, 130]}>
      <thead><tr><th>Template</th><th>For</th><th>Approved</th><th>Status</th></tr></thead>
      <tbody>{s.templates.map((t) => (
        <tr key={t.id}>
          <td><div><span className="item-id">{t.id}</span>{t.name}</div><details><summary className="small">Text</summary><div className="copy">{t.body}</div></details></td>
          <td className="muted">{PRODUCT_LABEL[t.product]}, {OFFER_LABEL[t.offerType]}, {CHANNEL_LABEL[t.channel]}</td>
          <td>{userById(s, t.approvedBy).name}<div className="small faint">{day(t.approvedAt)}</div></td>
          <td>{t.status === 'active' ? <Lozenge tone="success">Active</Lozenge> : <Lozenge tone="moved" title={t.staleReason}>Out of date</Lozenge>}</td>
        </tr>
      ))}</tbody></FixedTable>
  );
}

function Settings() {
  const { s, me } = useStore();
  const [x, setX] = useState(s.settings);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  if (!me) return null;
  return (
    <div className="stack loose" style={{ maxWidth: 560 }}>
      <label className="field"><span>Review SLA <span className="hint">business days per round</span></span><input type="number" min={1} max={15} value={x.slaBusinessDaysPerRound} onChange={(e) => setX({ ...x, slaBusinessDaysPerRound: Number(e.target.value) })} /></label>
      <label className="field"><span>Spot-check rate for template approvals, % <span className="hint">now {pct(s.settings.spotCheckRate)}</span></span><input type="number" min={0} max={100} value={Math.round(x.spotCheckRate * 100)} onChange={(e) => setX({ ...x, spotCheckRate: Number(e.target.value) / 100 })} /></label>
      <label className="field"><span>Judgment calls shown before "show more"</span><input type="number" min={1} max={10} value={x.advisoryCap} onChange={(e) => setX({ ...x, advisoryCap: Number(e.target.value) })} /></label>
      <label className="field"><span>Business time zone <span className="hint">"today", due dates and the rules in effect are counted here</span></span><input type="text" value={x.timeZone} onChange={(e) => setX({ ...x, timeZone: e.target.value.trim() })} placeholder="America/Chicago" /></label>
      <label className="check"><input type="checkbox" checked={x.autoApproveTemplateMatches} onChange={(e) => setX({ ...x, autoApproveTemplateMatches: e.target.checked })} /><span>Approve exact template matches automatically; otherwise they go to the fast lane</span></label>
      {msg && (msg.ok ? <Note tone="good">{msg.text}</Note> : <ErrorText error={msg.text} />)}
      <div><button className="primary" onClick={() => { const r = act((st, c) => updateSettings(st, c, me.id, x)); setMsg(r.ok ? { ok: true, text: 'Saved. The change is in the audit log.' } : { ok: false, text: r.error }); }}>Save settings</button></div>
    </div>
  );
}
