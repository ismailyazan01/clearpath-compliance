import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { CHANNELS, type Channel, type OfferType, type Product } from '../../../src/types.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL, type Asset } from '../../../src/review/model.js';
import { PLATFORMS, advisory, blocking, humanChecks, needsHuman, precheck, type Draft } from '../../../src/review/precheck.js';
import { expectedDecision } from '../../../src/review/routing.js';
import { teamNorm } from '../../../src/review/metrics.js';
import { itemById, latest, saveDraft, submit } from '../../../src/review/workflow.js';
import { sha256Bytes } from '../../../src/util/sha256.js';
import { act, currentRef, useStore } from '../store';
import { HUMAN_CHECKS } from '../data';
import { go, home, href, query } from '../router';
import { diffWords } from '../lib/diff';
import { fmtDate, plural, todayIso } from '../lib/format';
import { ErrorText, Lozenge, MarkedCopy, Note, PageHead, Quote } from '../components/ui';

const PRODUCTS: Product[] = ['personal_loan', 'credit_card', 'mortgage'];

export function Submit({ reviseId }: { reviseId?: string }) {
  const { s, me } = useStore();
  const draftId = query().get('draft') ?? undefined;
  const source = reviseId ? itemById(s, reviseId) : draftId ? s.items.find((i) => i.id === draftId) : undefined;
  const prev = source && latest(source);
  const partnerUser = me?.role === 'partner' ? s.partners.find((p) => p.id === me.partnerId) : undefined;
  const managed = me?.role === 'affiliate_manager' ? s.partners.filter((p) => p.managerId === me.id) : [];

  const [d, setD] = useState<Draft>(() => source ? {
    title: source.title, description: source.description, product: source.product, offerType: source.offerType, channel: source.channel,
    platform: source.platform, partnerId: source.partnerId, landingPageUrl: source.landingPageUrl, targetLaunch: source.targetLaunch,
    copy: source.draft?.copy ?? prev?.copy ?? '',
  } : {
    title: '', description: '', copy: '',
    channel: partnerUser || me?.role === 'affiliate_manager' ? 'affiliate' : undefined, partnerId: partnerUser?.id,
  });
  const [assets, setAssets] = useState<Asset[]>(source?.draft?.assets ?? prev?.assets ?? []);
  const [explain, setExplain] = useState<Record<string, string>>({});
  const [changeNote, setChangeNote] = useState('');
  const [error, setError] = useState<string>();
  const seen = useRef(new Set<string>());
  const deferred = useDeferredValue(d);
  const today = todayIso();
  const ref = currentRef();
  const pc = useMemo(() => precheck(deferred, ref, today), [deferred, ref, today]);
  for (const f of blocking(pc)) seen.current.add(f.key);

  if (!me) return null;
  if (partnerUser?.tier === 3) {
    return <Note>{partnerUser.name} is a template-only partner. <a href={href('/templates')}>Choose an approved template</a></Note>;
  }
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => {
    const n = { ...x, [k]: v };
    if (k === 'product' && v === 'mortgage') n.offerType = 'prequalification';
    if (k === 'channel' && !PLATFORMS[v as Channel]) n.platform = undefined;
    if (k === 'channel' && v !== 'affiliate') n.partnerId = undefined;
    return n;
  });
  const missing = new Set(pc.intake.map((i) => i.field));
  const blockers = blocking(pc);
  const unexplained = blockers.filter((f) => (explain[f.key]?.trim().length ?? 0) < 10);
  const insert = (text: string) => set('copy', d.copy.trim() ? `${d.copy.replace(/\s+$/, '')}\n${text}` : text);
  const expected = expectedDecision(today, s.settings.slaBusinessDaysPerRound);
  const channelOptions = partnerUser || me.role === 'affiliate_manager' ? (['affiliate'] as Channel[]) : CHANNELS.filter((c) => c !== 'affiliate');
  const field = (k: string, extra = '') => `field${extra}${missing.has(k) ? ' missing' : ''}`;

  async function addFiles(files: FileList | null) {
    if (!files) return;
    const out: Asset[] = [];
    for (const f of Array.from(files)) {
      if (f.size > 25_000_000) { setError(`${f.name} is larger than 25 MB.`); continue; }
      out.push({ name: f.name, bytes: f.size, sha256: sha256Bytes(new Uint8Array(await f.arrayBuffer())) });
    }
    setAssets((a) => [...a, ...out]);
  }

  function doSubmit() {
    const responses = Object.fromEntries(blockers.map((f) => [f.key, explain[f.key] ?? '']));
    const r = act((st, c) => submit(st, c, me!.id, {
      itemId: source?.id, draft: d, assets, responses, seenBlocking: [...seen.current], changeNote,
      requesterId: source?.requesterId,
    }));
    if (!r.ok) { setError(r.error); return; }
    go(`/item/${r.value.id}`);
  }
  function doSave() {
    const r = act((st, c) => saveDraft(st, c, me!.id, { itemId: source?.status === 'draft' ? source.id : undefined, draft: d, assets }));
    if (!r.ok) setError(r.error); else go(`/item/${r.value.id}`);
  }

  const feedback = reviseId && source ? source.comments.filter((c) => !c.internal && c.version === prev?.n && c.authorId !== me.id) : [];
  const humans = humanChecks(HUMAN_CHECKS, d);
  const adv = advisory(pc);
  const passed = pc.autoChecks.filter((a) => a.status === 'pass').length;

  return (
    <div>
      <PageHead title={reviseId ? `Revise ${source?.id}` : source?.status === 'draft' ? `Draft ${source.id}` : 'New submission'}
        crumbs={[['ClearPath Review', href(home(me))], ...(source ? [[source.id, href(`/item/${source.id}`)] as [string, string]] : [])]}
        lede="The pre-check runs as you type, against the rules compliance uses today. Fix what you can before you submit." />
      <div className="split">
        <div className="panel stack loose">
          {feedback.length > 0 && (
            <section className="stack">
              <h2>Feedback on version {prev?.n}</h2>
              {feedback.map((c) => <div key={c.id} className="reply">{c.text}</div>)}
            </section>
          )}
          {source?.reReview && <Note tone="warn">{source.reReview.reason} Update the copy and resubmit by {fmtDate(source.reReview.dueBy)}.</Note>}
          <div className="fields">
            <label className={field('title', ' full')}><span>Title</span>
              <input type="text" value={d.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Holiday debt consolidation carousel" />
            </label>
            <label className={field('product')}><span>Product</span>
              <select value={d.product ?? ''} onChange={(e) => set('product', (e.target.value || undefined) as Product)}>
                <option value="">Choose</option>
                {PRODUCTS.map((p) => <option key={p} value={p}>{PRODUCT_LABEL[p]}</option>)}
              </select>
            </label>
            <label className={field('offerType')}><span>Offer type <span className="hint">prequalification is "check your rate"</span></span>
              <select value={d.offerType ?? ''} onChange={(e) => set('offerType', (e.target.value || undefined) as OfferType)} disabled={d.product === 'mortgage'}>
                <option value="">Choose</option>
                {(['product', 'prequalification'] as OfferType[]).map((o) => <option key={o} value={o}>{OFFER_LABEL[o]}</option>)}
              </select>
            </label>
            <label className={field('channel')}><span>Channel</span>
              <select value={d.channel ?? ''} onChange={(e) => set('channel', (e.target.value || undefined) as Channel)} disabled={channelOptions.length === 1}>
                <option value="">Choose</option>
                {channelOptions.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
              </select>
            </label>
            {d.channel && PLATFORMS[d.channel] && (
              <label className={field('platform')}><span>Platform</span>
                <select value={d.platform ?? ''} onChange={(e) => set('platform', e.target.value || undefined)}>
                  <option value="">Choose</option>
                  {PLATFORMS[d.channel]!.map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
            )}
            {d.channel === 'affiliate' && (
              <label className={field('partnerId')}><span>Affiliate partner</span>
                {partnerUser ? <input type="text" value={partnerUser.name} disabled /> : (
                  <select value={d.partnerId ?? ''} onChange={(e) => set('partnerId', e.target.value || undefined)}>
                    <option value="">Choose</option>
                    {managed.map((p) => <option key={p.id} value={p.id} disabled={p.tier === 3}>{p.name} (tier {p.tier}{p.tier === 3 ? ', templates only' : ''})</option>)}
                  </select>
                )}
              </label>
            )}
            <label className={field('landingPageUrl')}><span>Landing page URL</span>
              <input type="url" value={d.landingPageUrl ?? ''} onChange={(e) => set('landingPageUrl', e.target.value)} placeholder="https://" />
            </label>
            <label className={field('targetLaunch')}><span>Target launch</span>
              <input type="date" value={d.targetLaunch ?? ''} min={today} onChange={(e) => set('targetLaunch', e.target.value || undefined)} />
            </label>
            <label className="field full"><span>What is it? <span className="hint">format, sizes, audience, anything the reviewer should know</span></span>
              <input type="text" value={d.description ?? ''} onChange={(e) => set('description', e.target.value)} />
            </label>
            <label className={field('copy', ' full')}><span>Ad text <span className="hint">everything the consumer sees or hears, including fine print and on-screen text</span></span>
              <textarea className="copy-input" value={d.copy} onChange={(e) => set('copy', e.target.value)} spellCheck />
            </label>
            <div className="field full">
              <span>Creative files <span className="hint">optional; the approval attaches to the exact file</span></span>
              <input type="file" multiple aria-label="Creative files" onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
              {assets.map((a, i) => (
                <div key={i} className="row"><span>{a.name}</span><span className="faint">{(a.bytes / 1024).toFixed(0)} KB, SHA-256 <span className="mono">{a.sha256.slice(0, 12)}</span></span><button className="link" onClick={() => setAssets(assets.filter((_, j) => j !== i))}>Remove</button></div>
              ))}
              <span className="small faint">In this demo files stay in your browser. Only the name, size and fingerprint are recorded.</span>
            </div>
            {reviseId && (
              <label className="field full"><span>What did you change?</span>
                <input type="text" value={changeNote} onChange={(e) => setChangeNote(e.target.value)} placeholder='e.g. Added the full APR range and removed "pre-approved"' />
              </label>
            )}
          </div>
          {d.copy.trim() && (
            <section className="stack">
              <h2>Preview with findings</h2>
              <MarkedCopy copy={deferred.copy} findings={pc.findings} />
              {prev && prev.copy !== d.copy && (
                <details open>
                  <summary>Changes since version {prev.n}</summary>
                  <div className="copy">{diffWords(prev.copy, d.copy).map((x, i) => x.t === 'same' ? x.s : x.t === 'add' ? <ins key={i}>{x.s}</ins> : <del key={i}>{x.s}</del>)}</div>
                </details>
              )}
            </section>
          )}
        </div>

        <aside className="panel stack loose" aria-label="Pre-check">
          <section className="stack">
            <div className="section-head"><h2>Pre-check</h2><span className="muted" title={pc.referenceVersion}>Rules as of {fmtDate(today)}</span></div>
            {pc.intake.length > 0 && (
              <div className="finding blocking">
                <div className="kind"><Lozenge tone="removed">Missing details</Lozenge></div>
                <ul>{pc.intake.map((i) => <li key={i.field}>{i.message}</li>)}</ul>
              </div>
            )}
            {pc.intake.length === 0 && pc.findings.length === 0 && d.copy.trim() && (
              <Note tone="good">No automated findings. A reviewer still checks the overall impression, how disclosures are displayed, and fair lending. This item goes to the fast lane.</Note>
            )}
            {blockers.map((f) => (
              <div key={f.key} className="finding blocking">
                <div className="kind"><Lozenge tone="removed">Blocking</Lozenge><span className="rule">{f.criterionId}</span></div>
                <div className="title">{f.title}</div>
                {f.evidence.slice(0, 2).map((e, i) => <Quote key={i} text={e.quote} />)}
                {!f.evidence.length && <div className="muted">{f.message}</div>}
                <div>{f.fix}</div>
                {f.insert && <div className="acts"><button onClick={() => insert(f.insert!)}>Insert approved text</button><span className="small faint">{f.insert.length > 60 ? `${f.insert.slice(0, 60)}...` : f.insert}</span></div>}
                {explain[f.key] === undefined
                  ? <div className="acts"><button className="link" onClick={() => setExplain({ ...explain, [f.key]: '' })}>I think this is wrong: explain instead</button></div>
                  : <textarea aria-label={`Explanation for ${f.criterionId}`} placeholder="Why this is fine as written. The reviewer sees this." value={explain[f.key]} onChange={(e) => setExplain({ ...explain, [f.key]: e.target.value })} />}
                <div className="small faint">{f.citation}</div>
              </div>
            ))}
            {needsHuman(pc).map((f) => (
              <div key={f.key} className="finding needs_human"><div className="kind"><Lozenge tone="moved">Needs a person</Lozenge><span className="rule">{f.criterionId}</span></div><div className="title">{f.title}</div><div>{f.message}</div></div>
            ))}
            {adv.slice(0, s.settings.advisoryCap).map((f) => <Advisory key={f.key} f={f} product={d.product} />)}
            {adv.length > s.settings.advisoryCap && (
              <details><summary>{plural(adv.length - s.settings.advisoryCap, 'more judgment call')}</summary>
                <div className="stack">{adv.slice(s.settings.advisoryCap).map((f) => <Advisory key={f.key} f={f} product={d.product} />)}</div>
              </details>
            )}
            {pc.autoChecks.length > 0 && (
              <details>
                <summary>{plural(passed, 'check')} passed, {pc.autoChecks.length - passed} not triggered</summary>
                <AutoChecks checks={pc.autoChecks} />
              </details>
            )}
            {humans.length > 0 && (
              <details>
                <summary>A reviewer also checks {plural(humans.length, 'thing')} by eye</summary>
                <ul>{humans.map((h) => <li key={h.id}>{h.title}</li>)}</ul>
              </details>
            )}
          </section>
          <hr />
          <section className="stack">
            <p>Expected decision by <b>{fmtDate(expected, { weekday: true })}</b>, {s.settings.slaBusinessDaysPerRound} business days per round.</p>
            {d.targetLaunch && d.targetLaunch < expected && <Note tone="warn">The launch date is before the expected decision. Move the date, or tell your reviewer why it can't move.</Note>}
            <ErrorText error={error} />
            <div className="row">
              <button className="primary" disabled={pc.intake.length > 0 || unexplained.length > 0} onClick={doSubmit}>
                {reviseId ? `Submit version ${(prev?.n ?? 0) + 1}` : 'Submit for review'}
              </button>
              {!reviseId && <button onClick={doSave}>Save draft</button>}
            </div>
            {(pc.intake.length > 0 || unexplained.length > 0) && (
              <p className="muted">
                {pc.intake.length > 0 ? 'Fill in the missing details. ' : ''}
                {unexplained.length > 0 ? `Fix or explain ${plural(unexplained.length, 'blocking finding')}; an explanation needs at least 10 characters.` : ''}
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

export function AutoChecks({ checks }: { checks: { criterionId: string; title: string; status: string; message: string }[] }) {
  return (
    <ul className="plain-list">
      {checks.map((a) => (
        <li key={a.criterionId}>
          <Lozenge tone={a.status === 'pass' ? 'success' : 'default'}>{a.status === 'pass' ? 'Passed' : 'Not triggered'}</Lozenge>
          {' '}<span className="rule">{a.criterionId}</span> {a.title} <span className="faint">{a.message}</span>
        </li>
      ))}
    </ul>
  );
}

function Advisory({ f, product }: { f: ReturnType<typeof advisory>[number]; product?: Product }) {
  const { s } = useStore();
  const norm = product && f.featureId ? teamNorm(s, f.featureId, product) : undefined;
  return (
    <div className="finding advisory">
      <div className="kind"><Lozenge tone="moved">Judgment call</Lozenge><span className="rule">{f.featureId}</span></div>
      <div className="title">{f.title}</div>
      {f.evidence.slice(0, 1).map((e, i) => <Quote key={i} text={e.quote} />)}
      <div>{f.message}</div>
      {norm && norm.n >= 5 && product && <div className="muted">Team history for {PRODUCT_LABEL[product].toLowerCase()}: accepted as written in {norm.accepted} of {norm.n} recent items.</div>}
      {norm && norm.n < 5 && <div className="faint">Not enough history yet to show how the team usually decides this.</div>}
    </div>
  );
}
