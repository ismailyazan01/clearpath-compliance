import { useMemo, useState } from 'react';
import type { Template } from '../../../src/review/model.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL } from '../../../src/review/model.js';
import { precheck } from '../../../src/review/precheck.js';
import { renderTemplate, templateFieldProblems } from '../../../src/review/rules.js';
import { submit, userById } from '../../../src/review/workflow.js';
import { act, currentRef, useStore } from '../store';
import { go } from '../router';
import { addBusinessDays } from '../../../src/review/time.js';
import { fmtDate, pct, todayIso } from '../lib/format';
import { ErrorText, Notice } from '../components/ui';

export function Templates() {
  const { s, me } = useStore();
  const [pick, setPick] = useState<string>();
  if (!me) return null;
  const partnerUser = me.role === 'partner' ? s.partners.find((p) => p.id === me.partnerId) : undefined;
  const t = s.templates.find((x) => x.id === pick);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div>
          <h1>Approved templates</h1>
          <p className="muted">Copy that compliance has already approved. Fill in the partner fields only; an exact match is approved immediately under the template's approval, and {pct(s.settings.spotCheckRate)} are picked at random for a compliance spot check.</p>
        </div>
      </div>
      <div className="grid thirds">
        {s.templates.map((x) => (
          <div key={x.id} className="card pad stack tight">
            <div className="row between"><b>{x.name}</b>{x.status === 'active' ? <span className="pill good">✓ Active</span> : <span className="pill neutral">Out of date</span>}</div>
            <div className="small muted">{PRODUCT_LABEL[x.product]} · {OFFER_LABEL[x.offerType]} · {CHANNEL_LABEL[x.channel]} · {x.id}</div>
            <div className="small">Approved by {userById(s, x.approvedBy).name} on {fmtDate(x.approvedAt)}</div>
            {x.status === 'stale' && <div className="small tone-warning">{x.staleReason}: compliance must re-approve it before use.</div>}
            <div><button className="sm" disabled={x.status !== 'active' || me.role === 'requester'} onClick={() => setPick(x.id)}>Use this template</button></div>
          </div>
        ))}
      </div>
      {me.role === 'requester' && <Notice>Templates are for affiliate partners. Internal teams submit custom copy.</Notice>}
      {t && <UseTemplate key={t.id} t={t} partnerId={partnerUser?.id} />}
    </div>
  );
}

function UseTemplate({ t, partnerId: fixedPartner }: { t: Template; partnerId?: string }) {
  const { s, me } = useStore();
  const partners = fixedPartner ? s.partners.filter((p) => p.id === fixedPartner) : s.partners.filter((p) => p.managerId === me?.id);
  const [partnerId, setPartnerId] = useState(fixedPartner ?? partners[0]?.id ?? '');
  const partner = s.partners.find((p) => p.id === partnerId);
  const [url, setUrl] = useState(partner ? `https://${partner.domain}/go/clearpath` : '');
  const [launch, setLaunch] = useState(addBusinessDays(todayIso(), 1));
  const [error, setError] = useState<string>();
  const fields = { partner_name: partner?.name ?? '', tracking_url: url };
  const copy = renderTemplate(t, fields);
  const problems = templateFieldProblems(t, fields);
  const pc = useMemo(() => precheck({ title: t.name, product: t.product, offerType: t.offerType, channel: t.channel, partnerId, landingPageUrl: url, targetLaunch: launch, copy }, currentRef(), todayIso()), [t, partnerId, url, launch, copy]);
  const clean = pc.findings.length === 0 && pc.intake.length === 0 && problems.length === 0;
  function doSubmit() {
    const r = act((st, c) => submit(st, c, me!.id, {
      draft: { title: `${t.name} - ${partner?.name}`, description: `From template ${t.id}`, product: t.product, offerType: t.offerType, channel: t.channel, partnerId, landingPageUrl: url, targetLaunch: launch, copy },
      templateId: t.id, templateFields: fields,
    }));
    if (!r.ok) setError(r.error); else go(`/item/${r.value.id}`);
  }
  return (
    <div className="card pad stack">
      <h2>{t.name}</h2>
      <div className="fields">
        <label className="field"><span>Partner</span>
          <select value={partnerId} onChange={(e) => { setPartnerId(e.target.value); const p = s.partners.find((x) => x.id === e.target.value); if (p) setUrl(`https://${p.domain}/go/clearpath`); }} disabled={!!fixedPartner}>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Tracking link</span><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label className="field"><span>Target launch</span><input type="date" value={launch} onChange={(e) => setLaunch(e.target.value)} /></label>
      </div>
      <div>
        <h3>Copy that will be published</h3>
        <div className="copybox">{copy}</div>
        <p className="small faint" style={{ marginTop: 6 }}>The text can't be edited here. Need a change? Submit it as a normal item so a reviewer can look at it.</p>
      </div>
      {problems.map((p) => <div key={p} className="small tone-critical">{p}</div>)}
      {clean
        ? <Notice tone="good">Exact match to {t.id}, and it passes every check under today's rules. It will be approved as soon as you submit{fixedPartner ? '' : ` for ${partner?.name}`}.</Notice>
        : pc.findings.length > 0 && <Notice tone="warning">Under today's rules this template has findings, so it will go to a reviewer instead of being approved automatically.</Notice>}
      <ErrorText error={error} />
      <div><button className="primary" disabled={problems.length > 0 || !partnerId} onClick={doSubmit}>Submit</button></div>
    </div>
  );
}
