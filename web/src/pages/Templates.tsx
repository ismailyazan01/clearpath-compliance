import { useMemo, useState } from 'react';
import type { Template } from '../../../src/review/model.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL } from '../../../src/review/model.js';
import { precheck } from '../../../src/review/precheck.js';
import { renderTemplate, templateFieldProblems } from '../../../src/review/rules.js';
import { submit, userById } from '../../../src/review/workflow.js';
import { addBusinessDays } from '../../../src/review/time.js';
import { act, currentRef, useStore } from '../store';
import { go } from '../router';
import { fmtDate, pct, todayIso } from '../lib/format';
import { ErrorText, Lozenge, Note, PageHead, Person } from '../components/ui';
import { FixedTable } from '../components/Table';

export function Templates() {
  const { s, me } = useStore();
  const [pick, setPick] = useState<string>();
  if (!me) return null;
  const partnerUser = me.role === 'partner' ? s.partners.find((p) => p.id === me.partnerId) : undefined;
  const t = s.templates.find((x) => x.id === pick);
  return (
    <div className="stack loose">
      <PageHead title="Approved templates" lede={`Copy compliance has already approved. Fill in the partner fields only. An exact match is approved at once under the template's approval, and ${pct(s.settings.spotCheckRate)} are picked at random for a compliance spot check.`} />
      {me.role === 'requester' && <Note>Templates are for affiliate partners. Internal teams submit custom copy.</Note>}
      <div className="panel">
      <FixedTable widths={[undefined, 260, 220, 170]}>
          <thead><tr><th>Template</th><th>For</th><th>Approved</th><th /></tr></thead>
          <tbody>
            {s.templates.map((x) => (
              <tr key={x.id}>
                <td><div><span className="item-id">{x.id}</span>{x.name}</div>{x.status === 'stale' && <div className="small warn" style={{ marginTop: 4 }}><Lozenge tone="moved">Out of date</Lozenge> {x.staleReason}. Compliance must approve it again before use.</div>}</td>
                <td className="muted">{PRODUCT_LABEL[x.product]}, {OFFER_LABEL[x.offerType]}, {CHANNEL_LABEL[x.channel]}</td>
                <td><Person user={userById(s, x.approvedBy)} /><div className="small faint" style={{ marginLeft: 26 }}>{fmtDate(x.approvedAt, { year: true })}</div></td>
                <td className="right">{pick === x.id ? <Lozenge tone="inprogress">Selected</Lozenge> : <button disabled={x.status !== 'active' || me.role === 'requester'} onClick={() => setPick(x.id)}>Use this template</button>}</td>
              </tr>
            ))}
          </tbody>
      </FixedTable>
      </div>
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
    <section className="panel stack" style={{ maxWidth: 880 }}>
      <h2>Use {t.name}</h2>
      <div className="fields" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <label className="field"><span>Partner</span>
          <select value={partnerId} onChange={(e) => { setPartnerId(e.target.value); const p = s.partners.find((x) => x.id === e.target.value); if (p) setUrl(`https://${p.domain}/go/clearpath`); }} disabled={!!fixedPartner}>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Tracking link</span><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label className="field"><span>Target launch</span><input type="date" value={launch} onChange={(e) => setLaunch(e.target.value)} /></label>
      </div>
      <h3>Copy that will be published</h3>
      <div className="copy">{copy}</div>
      <p className="small faint">The text can't be edited here. To change it, submit a normal item so a reviewer can look at it.</p>
      {problems.map((p) => <p key={p} className="bad">{p}</p>)}
      {clean
        ? <Note tone="good">Exact match to {t.id}, and it passes every check under today's rules. It is approved as soon as you submit{fixedPartner ? '' : ` for ${partner?.name}`}.</Note>
        : pc.findings.length > 0 && <Note tone="warn">Under today's rules this template has findings, so it goes to a reviewer instead of being approved automatically.</Note>}
      <ErrorText error={error} />
      <div><button className="primary" disabled={problems.length > 0 || !partnerId} onClick={doSubmit}>Submit</button></div>
    </section>
  );
}
