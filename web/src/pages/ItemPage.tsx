import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Comment, CommentAnchor, Finding, Submission, Version } from '../../../src/review/model.js';
import { DISMISS_REASONS, type DismissReason } from '../../../src/review/model.js';
import { advisory, blocking, humanChecks, needsHuman } from '../../../src/review/precheck.js';
import { LANE_HELP, LANE_LABEL, laneOf } from '../../../src/review/routing.js';
import { teamNorm } from '../../../src/review/metrics.js';
import { evidencePack } from '../../../src/review/export.js';
import { addMonths } from '../../../src/review/time.js';
import * as wf from '../../../src/review/workflow.js';
import { act, ctx, useStore } from '../store';
import { HUMAN_CHECKS } from '../data';
import { home, href } from '../router';
import { diffWords } from '../lib/diff';
import { download } from '../lib/download';
import { ago, fmtDate, fmtDateTime, plural, todayIso } from '../lib/format';
import { Avatar, Crumbs, Due, ErrorText, KIND_LABEL, KIND_TONE, Lozenge, MarkedCopy, Note, Person, Quote, Reveal, Seg, StatusText, Tabs, segmentText } from '../components/ui';
import { ItemPath } from '../components/Pipeline';
import { Icon } from '../components/icons';
import { AutoChecks } from './Submit';
import { CreativeFile } from '../components/CreativeFile';
import { PastDecisionsLink } from './History';

type Run = (fn: Parameters<typeof act>[0]) => boolean;

function useRun(): [Run, string | undefined] {
  const [error, setError] = useState<string>();
  const run: Run = (fn) => { const r = act(fn); setError(r.ok ? undefined : r.error); return r.ok; };
  return [run, error];
}

export function ItemPage({ id }: { id: string }) {
  const { s, me } = useStore();
  const it = s.items.find((i) => i.id === id);
  const [vn, setVn] = useState<number>();
  const [diff, setDiff] = useState(false);
  const [focus, setFocus] = useState<string>();
  // Commenting on selected text: the selection under the floating button, the anchor waiting in
  // the comment box, and the comment whose text is highlighted (hovered, or picked with "Show in ad").
  const [sel, setSel] = useState<CommentAnchor>();
  const [pending, setPending] = useState<CommentAnchor>();
  const [hoverC, setHoverC] = useState<string>();
  const [pinC, setPinC] = useState<string>();
  const copyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onChange = () => { const x = window.getSelection(); if (!x || x.isCollapsed) setSel(undefined); };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, []);
  if (!me) return null;
  if (!it || !wf.canSee(s, me, it)) return <p className="empty">This item doesn't exist, or {me.name} can't see it.</p>;
  const compliance = wf.isCompliance(me);
  const requesterSide = wf.isRequesterSide(s, me, it);
  const v = it.versions.find((x) => x.n === vn) ?? wf.latest(it);
  const prev = v ? it.versions.find((x) => x.n === v.n - 1) : undefined;
  const name = (uid?: string) => (uid ? wf.userById(s, uid).name : '-');
  const lane = laneOf(it);
  const reviewing = compliance && (it.status === 'submitted' || it.status === 'in_review') && v && v.n === wf.latest(it)!.n;

  const back: [string, string] = compliance ? (lane ? ['Queue', href('/queue')] : ['All items', href('/items')]) : ['My items', href('/mine')];
  const person = (uid?: string) => (uid ? <Person user={wf.userById(s, uid)} /> : <Person />);
  const staff = compliance || me.role === 'legal';
  const anchored = v ? it.comments.filter((c) => c.anchor?.version === v.n && (staff || !c.internal)).map((c) => ({ id: c.id, ...c.anchor! })) : [];
  const canComment = it.status !== 'draft';

  /** Turns the browser selection inside the ad text into offsets in this version's copy. */
  const captureSelection = () => {
    const box = copyRef.current?.querySelector('.copy');
    if (document.activeElement && copyRef.current?.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON') return;
    const x = window.getSelection();
    if (!v || !box || !x || x.rangeCount === 0 || x.isCollapsed) { setSel(undefined); return; }
    const r = x.getRangeAt(0);
    if (!box.contains(r.startContainer) || !box.contains(r.endContainer)) { setSel(undefined); return; }
    const offset = (node: Node, o: number) => { const pre = document.createRange(); pre.setStart(box, 0); pre.setEnd(node, o); return pre.toString().length; };
    let start = offset(r.startContainer, r.startOffset);
    let end = offset(r.endContainer, r.endOffset);
    while (start < end && /\s/.test(v.copy[start])) start++;
    while (end > start && /\s/.test(v.copy[end - 1])) end--;
    if (start >= end || end - start > wf.MAX_ANCHOR_CHARS) { setSel(undefined); return; }
    setSel({ version: v.n, start, end, quote: v.copy.slice(start, end) });
  };
  const showComment = (c: Comment) => {
    if (!c.anchor) return;
    setVn(c.anchor.version);
    setDiff(false);
    setPinC(c.id);
    requestAnimationFrame(() => document.querySelector(`.copy mark[data-comments~="${c.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };

  return (
    <div className="stack loose">
      <div className="page-head item-head" style={{ marginBottom: 0 }}>
        <div className="stack" style={{ gap: 4 }}>
          <Crumbs crumbs={[['ClearPath Review', href(home(me))], back, [it.id]]} />
          <div className="row">
            <span className="item-type" aria-hidden><Icon.Doc /></span>
            <span className="item-id" style={{ marginRight: 0 }}>{it.id}</span>
            <StatusText it={it} />
            {it.templateId && <span className="muted">From template <span className="mono">{it.templateId}</span></span>}
          </div>
          <h1>{it.title || 'Untitled draft'}</h1>
          <div className="muted">{segmentText(it, s)}</div>
        </div>
        {compliance && it.versions.length > 0 && <button onClick={() => download(`${it.id}-evidence.json`, JSON.stringify(evidencePack(s, it.id), null, 2), 'application/json')}>Download evidence pack</button>}
      </div>

      <ItemPath it={it} />

      {((compliance && lane) || it.reReview || (it.spotCheck?.status === 'pending' && compliance)) && (
        <div className="stack">
          {compliance && lane && <Note><b>{LANE_LABEL[lane]}.</b> {LANE_HELP[lane]}</Note>}
          {it.reReview && <Note tone="warn"><b>Update required by {fmtDate(it.reReview.dueBy)}.</b> {it.reReview.reason}</Note>}
          {it.spotCheck?.status === 'pending' && compliance && <SpotCheckPanel it={it} />}
        </div>
      )}

      <div className="split">
        <div className="stack loose">
          {v ? (
            <section className="panel stack">
              <div className="section-head" style={{ marginBottom: 0 }}>
                <h2>Version {v.n}</h2>
                <span className="muted">{fmtDateTime(v.createdAt)} by {name(v.authorId)}</span>
              </div>
              {(it.versions.length > 1 || prev) && (
                <div className="row">
                  {it.versions.length > 1 && <Seg label="Version" value={v.n} onChange={setVn} options={it.versions.map((x) => [x.n, `v${x.n}`] as [number, string])} />}
                  {prev && <label className="check"><input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} /><span>Show changes from v{prev.n}</span></label>}
                </div>
              )}
              {v.changeNote && <div className="reply"><b>Requester's note:</b> {v.changeNote}</div>}
              {diff && prev
                ? <div className="copy">{diffWords(prev.copy, v.copy).map((x, i) => x.t === 'same' ? x.s : x.t === 'add' ? <ins key={i}>{x.s}</ins> : <del key={i}>{x.s}</del>)}</div>
                : (
                  <div className="copy-wrap" ref={copyRef} onMouseUp={canComment ? captureSelection : undefined} onKeyUp={canComment ? captureSelection : undefined}>
                    <MarkedCopy copy={v.copy} findings={v.precheck.findings.filter((f) => !f.source)} focusKey={focus} dismissed={new Set(Object.entries(v.review.dispositions).filter(([, d]) => d.status === 'dismissed').map(([k]) => k))}
                      comments={anchored} commentFocus={hoverC ?? pinC} />
                    {sel ? (
                      <div className="selection-bar" role="status">
                        <button className="primary comment-on-selection" onMouseDown={(e) => e.preventDefault()}
                          onClick={() => { setPending(sel); setSel(undefined); window.getSelection()?.removeAllRanges(); }}>
                          <Icon.Comment />Comment
                        </button>
                        <span className="grow">on “{sel.quote.length > 120 ? `${sel.quote.slice(0, 119)}…` : sel.quote}”</span>
                      </div>
                    ) : canComment && <p className="small faint selection-hint">Select words in the ad to comment on them.</p>}
                  </div>
                )}
              {v.assets.length > 0 && (
                <div className="stack" style={{ gap: 8 }}>
                  <h3>Creative files</h3>
                  {v.assets.map((a) => <CreativeFile key={a.sha256} asset={a} copy={v.copy} isSource={a.sha256 === v.copySource} side="reviewer" />)}
                </div>
              )}
              <p className="small faint">Checked {fmtDate(v.precheck.ruleDate, { year: true })} against rules <span className="mono">{v.precheck.referenceVersion}</span>. Content hash <span className="mono">{v.contentHash.slice(0, 16)}</span>.</p>
            </section>
          ) : (
            <section className="panel stack"><h2>Draft</h2><div className="copy">{it.draft?.copy || <span className="faint">No text yet</span>}</div></section>
          )}
          {it.decisions.length > 0 && <DecisionRecords it={it} />}
          <Activity it={it} pending={pending} onClearPending={() => setPending(undefined)} onHoverComment={setHoverC} onShowComment={showComment} />
        </div>

        <aside className="side" aria-label="Details and actions">
          <section className="panel">
            <dl className="details">
              <dt>Status</dt><dd><StatusText it={it} /></dd>
              <dt>Reviewer</dt><dd>{person(it.assigneeId)}</dd>
              <dt>Requester</dt><dd>{person(it.requesterId)}</dd>
              {it.submittedById !== it.requesterId && <><dt>Submitted by</dt><dd>{person(it.submittedById)}</dd></>}
              {(it.dueBy || it.status === 'escalated') && <><dt>Due</dt><dd><Due it={it} /></dd></>}
              {it.targetLaunch && <><dt>Target launch</dt><dd>{fmtDate(it.targetLaunch, { weekday: true })}</dd></>}
              <dt>Round</dt><dd>{it.versions.length || <span className="faint">-</span>}</dd>
              {it.decisions.at(-1)?.expiresOn && <><dt>Approval expires</dt><dd>{fmtDate(it.decisions.at(-1)!.expiresOn, { year: true })}</dd></>}
              {it.landingPageUrl && <><dt>Landing page</dt><dd><a href={it.landingPageUrl} target="_blank" rel="noopener noreferrer">{it.landingPageUrl.replace(/^https?:\/\//, '')}</a></dd></>}
            </dl>
          </section>
          {reviewing && <ReviewPanel it={it} v={v} onFocus={setFocus} />}
          {compliance && it.status === 'pending_second_approval' && <SecondApprovalPanel it={it} />}
          {it.status === 'escalated' && <EscalationPanel it={it} />}
          {requesterSide && <RequesterPanel it={it} />}
          {v && !reviewing && (compliance || !requesterSide) && <FindingsReadOnly v={v} onFocus={setFocus} product={it.product} />}
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ReviewPanel({ it, v, onFocus }: { it: Submission; v: Version; onFocus: (k?: string) => void }) {
  const { s, me } = useStore();
  const [run, error] = useRun();
  const [showAll, setShowAll] = useState(false);
  if (!me) return null;
  const c = ctx();
  const blockers = wf.approvalBlockers(s, c, it);
  const human = humanChecks(HUMAN_CHECKS, it);
  const adv = advisory(v.precheck);
  const reviewers = s.users.filter(wf.isCompliance);
  const problemReasons = c.ref.reasons.filter((r) => r.kind !== 'acceptance');
  const mine = it.assigneeId === me.id;
  const ticked = human.filter((h) => v.review.checklist[h.id]).length;

  return (
    <section className="panel stack loose">
      <div className="section-head" style={{ marginBottom: 0 }}>
        <h2>Review</h2>
        {me.role === 'lead'
          ? <select style={{ width: 'auto' }} value={it.assigneeId ?? ''} onChange={(e) => run((st, cx) => wf.assign(st, cx, me.id, it.id, e.target.value))} aria-label="Assign reviewer">
              {reviewers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          : !mine && <button onClick={() => run((st, cx) => wf.assign(st, cx, me.id, it.id, me.id))}>Take this item</button>}
      </div>
      <ErrorText error={error} />

      <div className="stack loose">
        {[...blocking(v.precheck), ...needsHuman(v.precheck)].map((f) => <FindingReview key={f.key} it={it} v={v} f={f} run={run} onFocus={onFocus} />)}
        {adv.slice(0, showAll ? adv.length : s.settings.advisoryCap).map((f) => <FindingReview key={f.key} it={it} v={v} f={f} run={run} onFocus={onFocus} />)}
        {!showAll && adv.length > s.settings.advisoryCap && <div><button className="link" onClick={() => setShowAll(true)}>Show {plural(adv.length - s.settings.advisoryCap, 'more judgment call')}</button></div>}
        {v.precheck.findings.length === 0 && <Note tone="good">No automated findings on this version</Note>}
        {v.review.added.map((a) => (
          <div key={a.id} className="finding added">
            <div className="kind"><Lozenge tone={KIND_TONE.added}>{KIND_LABEL.added}</Lozenge></div>
            <div className="title">{c.ref.reasons.find((r) => r.id === a.reasonId)?.title}</div>
            {a.quote && <Quote text={a.quote} />}
            <div>{a.note}</div>
            <div className="acts"><span className="small faint">{wf.userById(s, a.by).name}, {ago(a.at)}</span><button className="link" onClick={() => run((st, cx) => wf.removeAddedFinding(st, cx, me.id, it.id, a.id))}>Remove</button></div>
          </div>
        ))}
        <div>
          <Reveal label="Add a finding the checks missed" className="link">
            {(close) => <AddFinding reasons={problemReasons} onSave={(reasonId, note, quote) => run((st, cx) => wf.addFinding(st, cx, me.id, it.id, reasonId, note, quote)) && close()} onCancel={close} />}
          </Reveal>
        </div>
      </div>

      <hr />
      <div className="stack">
        <div className="section-head"><h3>Human checklist</h3><span className="muted">{ticked} of {human.length}</span></div>
        <div className="checklist">
          {human.map((h) => (
            <label key={h.id} className="check">
              <input type="checkbox" checked={!!v.review.checklist[h.id]} onChange={(e) => run((st, cx) => wf.setChecklist(st, cx, me.id, it.id, h.id, e.target.checked))} />
              <span>{h.title} <span className="small faint">{h.citation}</span></span>
            </label>
          ))}
        </div>
        {v.precheck.autoChecks.length > 0 && (
          <details>
            <summary>{plural(v.precheck.autoChecks.filter((a) => a.status === 'pass').length, 'automated check')} passed</summary>
            <AutoChecks checks={v.precheck.autoChecks} />
          </details>
        )}
      </div>

      <hr />
      <div className="stack">
        <h3>Decision</h3>
        {blockers.length > 0 && (
          <div className="muted">
            <p>Approval is blocked until:</p>
            <ul>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          </div>
        )}
        {wf.needsSecondApproval(it) && blockers.length === 0 && <Note tone="warn">A blocking finding was dismissed, so a compliance lead must co-sign this approval.</Note>}
        <div className="row">
          <ApproveButton it={it} disabled={blockers.length > 0} run={run} />
          <Reveal label="Request changes">
            {(close) => <RequestChanges v={v} onSend={(msg) => run((st, cx) => wf.requestChanges(st, cx, me.id, it.id, msg)) && close()} onCancel={close} />}
          </Reveal>
        </div>
        <div className="row">
          <Reveal label="Escalate…">
            {(close) => <Escalate onSend={(to, q) => run((st, cx) => wf.escalate(st, cx, me.id, it.id, to, q)) && close()} onCancel={close} />}
          </Reveal>
          <Reveal label="Reject…" className="danger">
            {(close) => <Reject reasons={problemReasons} onSend={(rid, note) => run((st, cx) => wf.reject(st, cx, me.id, it.id, rid, note)) && close()} onCancel={close} />}
          </Reveal>
        </div>
      </div>
    </section>
  );
}

function FindingHead({ f }: { f: Finding }) {
  return (
    <>
      <div className="kind"><Lozenge tone={KIND_TONE[f.kind]}>{KIND_LABEL[f.kind]}</Lozenge><span className="rule">{f.criterionId ?? f.featureId}</span>{f.source && <span className="file-tag">In {f.source.name}</span>}</div>
      <div className="title">{f.title}</div>
    </>
  );
}

function FindingReview({ it, v, f, run, onFocus }: { it: Submission; v: Version; f: Finding; run: Run; onFocus: (k?: string) => void }) {
  const { s, me } = useStore();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState<DismissReason>('false_match');
  const [note, setNote] = useState('');
  if (!me) return null;
  const d = v.review.dispositions[f.key];
  const resp = v.responses[f.key];
  const norm = f.featureId ? teamNorm(s, f.featureId, it.product) : undefined;
  return (
    <div className={`finding ${f.kind}`} onMouseEnter={() => onFocus(f.key)} onMouseLeave={() => onFocus(undefined)}>
      <FindingHead f={f} />
      {f.evidence.slice(0, 2).map((e, i) => <Quote key={i} text={e.quote} />)}
      <div>{f.message}</div>
      {f.citation && <div className="small faint">{f.citation}</div>}
      {resp && <div className="reply"><b>Requester's explanation:</b> {resp.note}</div>}
      {norm && norm.n >= 5 && <div className="muted">Team history: accepted as written in {norm.accepted} of {norm.n} similar items ({Math.round((norm.rate ?? 0) * 100)}%).</div>}
      <PastDecisionsLink f={f} product={it.product} />
      {d ? (
        <div className="acts">
          <span className={d.status === 'confirmed' ? 'bad' : 'good'}>{d.status === 'confirmed' ? 'Confirmed: must change' : `Dismissed: ${DISMISS_REASONS[d.reason!]}`}</span>
          <span className="small faint">{wf.userById(s, d.by).name}{d.carriedFrom ? `, carried over from v${d.carriedFrom} because the text is unchanged` : `, ${ago(d.at)}`}</span>
          <button className="link" onClick={() => run((st, cx) => wf.disposeFinding(st, cx, me.id, it.id, f.key, 'clear'))}>Undo</button>
          {d.note && <div style={{ flexBasis: '100%' }}>Note: {d.note}</div>}
        </div>
      ) : dismissing ? (
        <div className="inline-form">
          <label className="field"><span>Reason</span><select value={reason} onChange={(e) => setReason(e.target.value as DismissReason)}>{Object.entries(DISMISS_REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>{f.kind === 'blocking' ? 'Why it is fine' : 'Note'} <span className="hint">{f.kind === 'blocking' ? 'required for a blocking finding' : 'optional'}</span></span><input type="text" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {f.kind === 'blocking' && <span className="muted">Dismissing a blocking finding means a lead must co-sign the approval.</span>}
          <div className="row"><button className="primary" onClick={() => run((st, cx) => wf.disposeFinding(st, cx, me.id, it.id, f.key, 'dismissed', reason, note)) && setDismissing(false)}>Dismiss</button><button onClick={() => setDismissing(false)}>Cancel</button></div>
        </div>
      ) : (
        <div className="acts">
          <button onClick={() => run((st, cx) => wf.disposeFinding(st, cx, me.id, it.id, f.key, 'confirmed'))}>{f.kind === 'advisory' ? 'Ask for a change' : 'Confirm'}</button>
          <button onClick={() => setDismissing(true)}>{f.kind === 'advisory' ? 'Fine as written' : 'Dismiss…'}</button>
        </div>
      )}
    </div>
  );
}

function ApproveButton({ it, disabled, run }: { it: Submission; disabled: boolean; run: Run }) {
  const { s, me } = useStore();
  const [open, setOpen] = useState(false);
  const [conditions, setConditions] = useState('');
  const [expires, setExpires] = useState(addMonths(todayIso(), s.settings.approvalValidityMonths));
  if (!me) return null;
  if (!open) return <button className="primary" disabled={disabled} onClick={() => setOpen(true)}>Approve…</button>;
  return (
    <div className="inline-form">
      <p>Approving version {wf.latest(it)!.n}. The approval attaches to this exact text and these files, by content hash, and records today's rules version.</p>
      <label className="field"><span>Conditions <span className="hint">optional, e.g. "Meta placements only"</span></span><input type="text" value={conditions} onChange={(e) => setConditions(e.target.value)} /></label>
      <label className="field"><span>Approval expires</span><input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
      <div className="row"><button className="primary" onClick={() => run((st, cx) => wf.approve(st, cx, me.id, it.id, { conditions, expiresOn: expires })) && setOpen(false)}>{wf.needsSecondApproval(it) ? 'Approve and send for second approval' : conditions.trim() ? 'Approve with conditions' : 'Approve'}</button><button onClick={() => setOpen(false)}>Cancel</button></div>
    </div>
  );
}

function RequestChanges({ v, onSend, onCancel }: { v: Version; onSend: (m: string) => void; onCancel: () => void }) {
  const [msg, setMsg] = useState('');
  const confirmed = v.precheck.findings.filter((f) => v.review.dispositions[f.key]?.status === 'confirmed');
  return (
    <>
      <p>The requester gets every confirmed finding ({confirmed.length}) and every finding you added ({v.review.added.length}), with quotes. Add a message if it helps.</p>
      <label className="field"><span>Message to the requester</span><textarea value={msg} onChange={(e) => setMsg(e.target.value)} /></label>
      <div className="row"><button className="primary" onClick={() => onSend(msg)}>Send back to requester</button><button onClick={onCancel}>Cancel</button></div>
    </>
  );
}

function AddFinding({ reasons, onSave, onCancel }: { reasons: { id: string; title: string; kind: string }[]; onSave: (r: string, n: string, q?: string) => void; onCancel: () => void }) {
  const [reasonId, setReasonId] = useState(reasons[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState('');
  return (
    <>
      <label className="field"><span>Reason</span>
        <select value={reasonId} onChange={(e) => setReasonId(e.target.value)}>
          {['hard', 'judgment', 'process'].map((k) => <optgroup key={k} label={k === 'hard' ? 'Checklist rule' : k === 'judgment' ? 'Judgment call' : 'Process or presentation'}>{reasons.filter((r) => r.kind === k).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</optgroup>)}
        </select>
      </label>
      <label className="field"><span>Quote from the copy <span className="hint">optional; must match the text exactly</span></span><input type="text" value={quote} onChange={(e) => setQuote(e.target.value)} /></label>
      <label className="field"><span>What needs to change</span><textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="muted">Findings you add count as "missed by automation" and feed the suggested rules on the dashboard.</p>
      <div className="row"><button className="primary" onClick={() => onSave(reasonId, note, quote || undefined)}>Add finding</button><button onClick={onCancel}>Cancel</button></div>
    </>
  );
}

function Escalate({ onSend, onCancel }: { onSend: (to: 'legal' | 'fair_lending', q: string) => void; onCancel: () => void }) {
  const [to, setTo] = useState<'legal' | 'fair_lending'>('legal');
  const [q, setQ] = useState('');
  return (
    <>
      <label className="field"><span>Escalate to</span><select value={to} onChange={(e) => setTo(e.target.value as 'legal')}><option value="legal">Legal</option><option value="fair_lending">Fair lending</option></select></label>
      <label className="field"><span>Question</span><textarea value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="row"><button className="primary" onClick={() => onSend(to, q)}>Escalate</button><button onClick={onCancel}>Cancel</button></div>
    </>
  );
}

function Reject({ reasons, onSend, onCancel }: { reasons: { id: string; title: string }[]; onSend: (r: string, n: string) => void; onCancel: () => void }) {
  const [rid, setRid] = useState(reasons[0]?.id ?? '');
  const [note, setNote] = useState('');
  return (
    <>
      <label className="field"><span>Main reason</span><select value={rid} onChange={(e) => setRid(e.target.value)}>{reasons.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
      <label className="field"><span>Explanation for the requester</span><textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="row"><button className="danger" onClick={() => onSend(rid, note)}>Reject</button><button onClick={onCancel}>Cancel</button></div>
    </>
  );
}

function Panel({ title, children }: { title: ReactNode; children: ReactNode }) {
  return <section className="panel stack"><h2>{title}</h2>{children}</section>;
}

function SecondApprovalPanel({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [run, error] = useRun();
  const [note, setNote] = useState('');
  if (!me) return null;
  const v = wf.latest(it)!;
  const p = it.pendingDecision!;
  const dismissed = blocking(v.precheck).filter((f) => v.review.dispositions[f.key]?.status === 'dismissed');
  return (
    <Panel title="Second approval">
      <p>{wf.userById(s, p.by).name} approved version {p.version} {ago(p.at)}{p.conditions ? ` with conditions: ${p.conditions}` : ''}. {dismissed.length === 1 ? 'This blocking finding was' : 'These blocking findings were'} dismissed:</p>
      {dismissed.map((f) => {
        const d = v.review.dispositions[f.key];
        return (
          <div key={f.key} className="finding blocking">
            <FindingHead f={f} />
            {f.evidence.slice(0, 1).map((e, i) => <Quote key={i} text={e.quote} />)}
            {v.responses[f.key] && <div className="reply"><b>Requester:</b> {v.responses[f.key].note}</div>}
            <div>{wf.userById(s, d.by).name} dismissed it as {DISMISS_REASONS[d.reason!].toLowerCase()}. Note: {d.note}</div>
          </div>
        );
      })}
      <ErrorText error={error} />
      {me.role === 'lead' ? (
        <>
          <div className="row"><button className="primary" disabled={p.by === me.id} onClick={() => run((st, c) => wf.secondApprove(st, c, me.id, it.id))}>Give second approval</button>{p.by === me.id && <span className="muted">You gave the first approval, so another lead must co-sign.</span>}</div>
          <div className="row" style={{ flexWrap: 'nowrap' }}><input type="text" aria-label="Reason for declining" placeholder="Why not; sent back to the reviewer" value={note} onChange={(e) => setNote(e.target.value)} /><button className="danger" onClick={() => run((st, c) => wf.declineSecondApproval(st, c, me.id, it.id, note))}>Decline</button></div>
        </>
      ) : <p className="muted">Waiting for a compliance lead</p>}
    </Panel>
  );
}

function EscalationPanel({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [answer, setAnswer] = useState('');
  const [run, error] = useRun();
  if (!me) return null;
  const e = it.escalations.find((x) => !x.resolvedAt)!;
  return (
    <Panel title={`Escalated to ${e.to === 'legal' ? 'legal' : 'fair lending'}`}>
      <p className="muted">{wf.userById(s, e.requestedBy).name} asked {ago(e.requestedAt)}. Answer due {fmtDate(e.dueBy, { weekday: true })}.</p>
      <div className="reply">{e.question}</div>
      {me.role === 'legal' ? (
        <>
          <label className="field"><span>Your answer <span className="hint">recorded on the item</span></span><textarea value={answer} onChange={(ev) => setAnswer(ev.target.value)} /></label>
          <ErrorText error={error} />
          <div className="row"><button className="primary" onClick={() => run((st, c) => wf.resolveEscalation(st, c, me.id, it.id, 'cleared', answer))}>Cleared</button><button className="danger" onClick={() => run((st, c) => wf.resolveEscalation(st, c, me.id, it.id, 'not_cleared', answer))}>Not cleared</button></div>
        </>
      ) : <p className="muted">The review continues when legal answers. Approval is blocked until then.</p>}
    </Panel>
  );
}

function SpotCheckPanel({ it }: { it: Submission }) {
  const { me } = useStore();
  const [note, setNote] = useState('');
  const [run, error] = useRun();
  if (!me) return null;
  return (
    <section className="panel stack">
      <h2>Spot check</h2>
      <p>This item was approved automatically as an exact match to template <span className="mono">{it.templateId}</span>, and picked at random for a check of the partner fields and the landing page.</p>
      <ErrorText error={error} />
      <div className="row">
        <button className="primary" onClick={() => run((st, c) => wf.resolveSpotCheck(st, c, me.id, it.id, true, ''))}>Looks right</button>
        <input type="text" style={{ maxWidth: 360 }} aria-label="What's wrong" placeholder="What's wrong; this withdraws the approval" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="danger" onClick={() => run((st, c) => wf.resolveSpotCheck(st, c, me.id, it.id, false, note))}>Withdraw approval</button>
      </div>
    </section>
  );
}

function FindingsReadOnly({ v, onFocus, product }: { v: Version; onFocus: (k?: string) => void; product: Submission['product'] }) {
  const { s } = useStore();
  const c = ctx();
  if (!v.precheck.findings.length && !v.review.added.length) return <Panel title="Findings"><p className="muted">No findings on version {v.n}</p></Panel>;
  return (
    <Panel title={`Findings on version ${v.n}`}>
      <div className="stack loose">
        {v.precheck.findings.map((f) => {
          const d = v.review.dispositions[f.key];
          return (
            <div key={f.key} className={`finding ${f.kind}`} onMouseEnter={() => onFocus(f.key)} onMouseLeave={() => onFocus(undefined)}>
              <FindingHead f={f} />
              {f.evidence.slice(0, 1).map((e, i) => <Quote key={i} text={e.quote} />)}
              {v.responses[f.key] && <div className="reply"><b>Requester's explanation:</b> {v.responses[f.key].note}</div>}
              <PastDecisionsLink f={f} product={product} />
              {d && <div><span className={d.status === 'confirmed' ? 'bad' : 'good'}>{d.status === 'confirmed' ? 'Change requested' : `Accepted: ${DISMISS_REASONS[d.reason!]}`}</span> <span className="faint">{wf.userById(s, d.by).name}</span>{d.note && <div>Note: {d.note}</div>}</div>}
            </div>
          );
        })}
        {v.review.added.map((a) => <div key={a.id} className="finding added"><div className="kind"><Lozenge tone={KIND_TONE.added}>{KIND_LABEL.added}</Lozenge></div><div className="title">{c.ref.reasons.find((r) => r.id === a.reasonId)?.title}</div>{a.quote && <Quote text={a.quote} />}<div>{a.note}</div></div>)}
      </div>
    </Panel>
  );
}

function RequesterPanel({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [run, error] = useRun();
  const [launch, setLaunch] = useState(todayIso());
  if (!me) return null;
  const v = wf.latest(it);
  const dec = wf.currentDecision(it);
  const name = (id?: string) => (id ? wf.userById(s, id).name : 'compliance');
  let body;
  switch (it.status) {
    case 'draft':
      body = <><p>Not submitted yet.</p><div><a className="button primary" href={href(`/new?draft=${it.id}`)}>Continue editing</a></div></>; break;
    case 'submitted': case 'in_review':
      body = <><p>With <b>{name(it.assigneeId)}</b>{it.status === 'submitted' ? ', waiting to be picked up' : ', in review'}. Decision due <b>{fmtDate(it.dueBy, { weekday: true })}</b>.</p><div><button className="danger" onClick={() => { if (confirm('Withdraw this item from review?')) run((st, c) => wf.withdraw(st, c, me.id, it.id)); }}>Withdraw</button></div></>; break;
    case 'escalated':
      body = <p>Compliance asked {it.escalations.at(-1)?.to === 'legal' ? 'legal' : 'fair lending'} a question. The answer is due {fmtDate(it.escalations.at(-1)?.dueBy, { weekday: true })}, and the review continues after that.</p>; break;
    case 'pending_second_approval':
      body = <p>Approved by {name(it.pendingDecision?.by)}, waiting for a second sign-off from a compliance lead.</p>; break;
    case 'changes_requested': {
      const req = [...it.comments].reverse().find((c) => !c.internal && c.version === v?.n && wf.isCompliance(wf.userById(s, c.authorId)));
      body = (
        <>
          <Note tone="warn">Changes requested on version {v?.n}</Note>
          {req && <div className="comment"><div className="who">{name(req.authorId)}, {ago(req.at)}</div><div className="body">{req.text}</div></div>}
          <div><a className="button primary" href={href(`/item/${it.id}/revise`)}>Revise and resubmit</a></div>
        </>
      );
      break;
    }
    case 'approved': case 'approved_with_conditions':
      body = (
        <>
          <Note tone="good">Version {dec?.version} approved{dec?.basis === 'template_match' ? ' automatically as an exact template match' : ` by ${name(dec?.by)}`}{dec?.secondApproval ? ` and ${name(dec.secondApproval.by)}` : ''}. Expires {fmtDate(dec?.expiresOn, { year: true })}.{dec?.conditions && <><br /><b>Conditions:</b> {dec.conditions}</>}</Note>
          {it.reReview && <div><a className="button primary" href={href(`/item/${it.id}/revise`)}>Submit an update</a></div>}
          {it.launchedAt ? <p>Live since {fmtDate(it.launchedAt)}. Publish only the approved version.</p> : (
            <div className="row"><label htmlFor="launched">Went live on</label><input id="launched" type="date" style={{ width: 160 }} value={launch} onChange={(e) => setLaunch(e.target.value)} /><button onClick={() => run((st, c) => wf.markLaunched(st, c, me.id, it.id, launch))}>Mark as live</button></div>
          )}
          <div><button onClick={() => { if (confirm('Mark this as taken down?')) run((st, c) => wf.retire(st, c, me.id, it.id)); }}>Taken down</button></div>
        </>
      ); break;
    case 'rejected':
      body = <p>Rejected by {name(dec?.by)}: {dec?.note}</p>; break;
    default:
      body = <p className="muted">{it.status === 'withdrawn' ? 'Withdrawn' : 'Taken down'}</p>;
  }
  return <Panel title="Status"><ErrorText error={error} />{body}</Panel>;
}

function DecisionRecords({ it }: { it: Submission }) {
  const { s } = useStore();
  const name = (id?: string) => (id ? wf.userById(s, id).name : '');
  return (
    <section className="panel stack">
      <h2>Decision record</h2>
      {it.decisions.map((d, i) => (
        <div key={i} className="stack" style={{ gap: 2, paddingTop: i ? 12 : 0, borderTop: i ? '1px solid var(--line)' : undefined }}>
          <div><b>{d.outcome === 'rejected' ? 'Rejected' : d.outcome === 'approved_with_conditions' ? 'Approved with conditions' : 'Approved'}</b>, version {d.version}, {fmtDateTime(d.at)}, {d.basis === 'template_match' ? `exact match to ${d.templateId}` : `by ${name(d.by)}`}{d.secondApproval && `, co-signed by ${name(d.secondApproval.by)}`}</div>
          {d.conditions && <div>Conditions: {d.conditions}</div>}
          {d.note && <div className="muted">{d.note}</div>}
          {d.expiresOn && <div>Expires {fmtDate(d.expiresOn, { year: true })}</div>}
          <div className="small faint">Rules <span className="mono">{d.referenceVersion}</span>, content <span className="mono">{d.contentHash.slice(0, 16)}</span></div>
        </div>
      ))}
    </section>
  );
}

interface CommentProps { pending?: CommentAnchor; onClearPending: () => void; onHoverComment: (id?: string) => void; onShowComment: (c: Comment) => void }

const short = (q: string, n = 140) => (q.length > n ? `${q.slice(0, n - 1)}…` : q);

function Activity({ it, ...cp }: { it: Submission } & CommentProps) {
  const { s } = useStore();
  const [tab, setTab] = useState<'comments' | 'history'>('comments');
  useEffect(() => { if (cp.pending) setTab('comments'); }, [cp.pending]);
  const n = s.events.filter((e) => e.itemId === it.id).length;
  return (
    <section className="panel">
      <h2 style={{ marginBottom: 8 }}>Activity</h2>
      <Tabs value={tab} onChange={setTab} tabs={[['comments', 'Comments'], ['history', `History (${n})`]]} />
      {tab === 'comments' ? <Conversation it={it} {...cp} /> : <History it={it} />}
    </section>
  );
}

function Conversation({ it, pending, onClearPending, onHoverComment, onShowComment }: { it: Submission } & CommentProps) {
  const { s, me } = useStore();
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (pending) { box.current?.focus(); box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, [pending]);
  if (!me) return null;
  const staff = wf.isCompliance(me) || me.role === 'legal';
  const shown = it.comments.filter((c) => staff || !c.internal);
  const send = () => {
    const r = act((st, c) => wf.comment(st, c, me.id, it.id, text, internal, pending));
    if (r.ok) { setText(''); setError(undefined); onClearPending(); } else setError(r.error);
  };
  return (
    <div className="activity">
      {it.status !== 'draft' && (
        <div className="activity-item">
          <Avatar user={me} size={32} />
          <div className="stack" style={{ gap: 8 }}>
            {pending && (
              <div className="anchor-quote pending">
                <span className="grow">Commenting on v{pending.version}: “{short(pending.quote)}”</span>
                <button className="icon-button" aria-label="Don't attach this text" title="Don't attach this text" onClick={onClearPending}><Icon.Close /></button>
              </div>
            )}
            <textarea ref={box} aria-label="Message" placeholder={pending ? 'What about this text?' : staff ? 'Message the requester, or write an internal note' : 'Message your reviewer'} value={text} onChange={(e) => setText(e.target.value)} />
            <ErrorText error={error} />
            <div className="row">
              <button className={internal ? undefined : 'primary'} onClick={send}>{internal ? 'Add internal note' : 'Send'}</button>
              {staff && <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /><span>Internal, for compliance and legal only</span></label>}
            </div>
          </div>
        </div>
      )}
      {shown.length === 0 && <p className="muted">No messages yet. Questions go here instead of email, so they stay with the item.</p>}
      {[...shown].reverse().map((c) => (
        <div key={c.id} className={`activity-item${c.internal ? ' internal' : ''}`}
          onMouseEnter={c.anchor ? () => onHoverComment(c.id) : undefined} onMouseLeave={c.anchor ? () => onHoverComment(undefined) : undefined}>
          <Avatar user={wf.userById(s, c.authorId)} size={32} />
          <div style={{ minWidth: 0 }}>
            <div className="by"><b>{wf.userById(s, c.authorId).name}</b><span>v{c.version}, {fmtDateTime(c.at)}{c.internal && ', internal note'}</span></div>
            {c.anchor && (
              <button className="anchor-quote" onClick={() => onShowComment(c)} onFocus={() => onHoverComment(c.id)} onBlur={() => onHoverComment(undefined)} title="Show this text in the ad">
                <span className="grow">On v{c.anchor.version}: “{short(c.anchor.quote)}”</span>
                <span className="show">Show in ad</span>
              </button>
            )}
            <div className="body">{c.text}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function History({ it }: { it: Submission }) {
  const { s } = useStore();
  const ev = s.events.filter((e) => e.itemId === it.id).reverse();
  return (
    <div className="activity">
      {ev.map((e) => {
        const u = wf.userById(s, e.actorId);
        return (
          <div key={e.id} className="activity-item">
            <Avatar user={u} size={32} />
            <div style={{ minWidth: 0 }}>
              <div className="by"><b>{u.name}</b><span>{fmtDateTime(e.at)}</span></div>
              <div className="body">{e.summary}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
