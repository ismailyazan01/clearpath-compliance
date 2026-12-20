import { useState } from 'react';
import type { Finding, Submission, Version } from '../../../src/review/model.js';
import { DISMISS_REASONS, type DismissReason } from '../../../src/review/model.js';
import { advisory, blocking, humanChecks, needsHuman } from '../../../src/review/precheck.js';
import { LANE_HELP, laneOf } from '../../../src/review/routing.js';
import { teamNorm } from '../../../src/review/metrics.js';
import { evidencePack } from '../../../src/review/export.js';
import * as wf from '../../../src/review/workflow.js';
import { act, ctx, useStore } from '../store';
import { HUMAN_CHECKS } from '../data';
import { href } from '../router';
import { diffWords } from '../lib/diff';
import { download } from '../lib/download';
import { ago, fmtDate, fmtDateTime, plural, todayIso } from '../lib/format';
import { Due, ErrorText, HighlightedCopy, Kind, LanePill, Notice, Quote, Reveal, Segment, StatusPill } from '../components/ui';
import { addMonths } from '../../../src/review/time.js';

export function ItemPage({ id }: { id: string }) {
  const { s, me } = useStore();
  const it = s.items.find((i) => i.id === id);
  const [vn, setVn] = useState<number>();
  const [diff, setDiff] = useState(false);
  const [focus, setFocus] = useState<string>();
  if (!me) return null;
  if (!it || !wf.canSee(s, me, it)) return <div className="empty">This item doesn't exist or isn't visible to {me.name}.</div>;
  const compliance = wf.isCompliance(me);
  const requesterSide = wf.isRequesterSide(s, me, it);
  const v = it.versions.find((x) => x.n === vn) ?? wf.latest(it);
  const prev = v ? it.versions.find((x) => x.n === v.n - 1) : undefined;
  const name = (uid?: string) => (uid ? wf.userById(s, uid).name : '-');
  const lane = laneOf(it);
  const dec = wf.currentDecision(it);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="stack tight">
          <div className="row"><span className="faint mono">{it.id}</span><StatusPill status={it.status} it={it} />{compliance && <LanePill it={it} />}{it.templateId && <span className="pill outline">Template {it.templateId}</span>}</div>
          <h1>{it.title || 'Untitled draft'}</h1>
          <Segment it={it} s={s} />
          <div className="small muted">
            Requested by {name(it.requesterId)}{it.submittedById !== it.requesterId ? ` (submitted by ${name(it.submittedById)})` : ''}
            {it.assigneeId && <> · Reviewer {name(it.assigneeId)}</>}
            {it.targetLaunch && <> · Target launch {fmtDate(it.targetLaunch, true)}</>}
            {it.landingPageUrl && <> · <a href={it.landingPageUrl} target="_blank" rel="noopener noreferrer">{it.landingPageUrl}</a></>}
          </div>
        </div>
        <div className="row"><Due it={it} />{compliance && it.versions.length > 0 && <button className="sm" onClick={() => download(`${it.id}-evidence.json`, JSON.stringify(evidencePack(s, it.id), null, 2), 'application/json')}>Download evidence pack</button>}</div>
      </div>

      {compliance && lane && <Notice>{LANE_HELP[lane]}</Notice>}
      {it.reReview && <Notice tone="warning"><b>Update required by {fmtDate(it.reReview.dueBy)}.</b> {it.reReview.reason}</Notice>}
      {it.spotCheck?.status === 'pending' && compliance && <SpotCheckPanel it={it} />}

      <div className="grid two">
        <div className="stack">
          {v ? (
            <div className="card">
              <div className="card-head">
                <div className="row">
                  {it.versions.length > 1 && (
                    <div className="segs">{it.versions.map((x) => <button key={x.n} className={`seg sm${x.n === v.n ? ' on' : ''}`} onClick={() => setVn(x.n)}>v{x.n}</button>)}</div>
                  )}
                  <span className="small muted">Version {v.n} · {fmtDateTime(v.createdAt)} by {name(v.authorId)}</span>
                </div>
                {prev && <label className="row small"><input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} /> Show changes from v{prev.n}</label>}
              </div>
              <div className="pad stack">
                {v.changeNote && <div className="small"><b>Requester's note:</b> {v.changeNote}</div>}
                {diff && prev
                  ? <div className="copybox diff">{diffWords(prev.copy, v.copy).map((x, i) => x.t === 'same' ? x.s : <span key={i} className={x.t}>{x.s}</span>)}</div>
                  : <HighlightedCopy copy={v.copy} findings={v.precheck.findings} focusKey={focus} dismissed={new Set(Object.entries(v.review.dispositions).filter(([, d]) => d.status === 'dismissed').map(([k]) => k))} />}
                {v.assets.length > 0 && (
                  <div className="small stack tight">{v.assets.map((a) => <div key={a.name} className="row"><span>📎 {a.name}</span><span className="faint mono">sha256 {a.sha256.slice(0, 16)}…</span></div>)}</div>
                )}
                <div className="small faint">Checked {fmtDate(v.precheck.ruleDate)} against <span className="mono">{v.precheck.referenceVersion}</span> · content hash <span className="mono">{v.contentHash.slice(0, 16)}…</span></div>
              </div>
            </div>
          ) : (
            <div className="card pad"><h3>Draft</h3><div className="copybox">{it.draft?.copy || <span className="faint">No text yet.</span>}</div></div>
          )}
          {it.decisions.length > 0 && <DecisionRecords it={it} />}
          <Conversation it={it} />
          <History it={it} />
        </div>

        <div className="stack">
          {compliance && (it.status === 'submitted' || it.status === 'in_review') && v && v.n === wf.latest(it)!.n && <ReviewPanel it={it} v={v} onFocus={setFocus} />}
          {compliance && it.status === 'pending_second_approval' && <SecondApprovalPanel it={it} />}
          {it.status === 'escalated' && <EscalationPanel it={it} />}
          {compliance && it.status !== 'submitted' && it.status !== 'in_review' && v && <FindingsReadOnly it={it} v={v} onFocus={setFocus} />}
          {requesterSide && <RequesterPanel it={it} />}
          {!compliance && !requesterSide && v && <FindingsReadOnly it={it} v={v} onFocus={setFocus} />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ReviewPanel({ it, v, onFocus }: { it: Submission; v: Version; onFocus: (k?: string) => void }) {
  const { s, me } = useStore();
  const [error, setError] = useState<string>();
  const run = (fn: Parameters<typeof act>[0]) => { const r = act(fn); setError(r.ok ? undefined : r.error); return r.ok; };
  const c = ctx();
  const blockers = wf.approvalBlockers(s, c, it);
  const human = humanChecks(HUMAN_CHECKS, it);
  const adv = advisory(v.precheck);
  const reviewers = s.users.filter(wf.isCompliance);
  const problemReasons = c.ref.reasons.filter((r) => r.kind !== 'acceptance');
  const [showAll, setShowAll] = useState(false);
  if (!me) return null;
  const mine = it.assigneeId === me.id;

  return (
    <div className="card">
      <div className="card-head">
        <h2>Review</h2>
        <div className="row">
          {me.role === 'lead'
            ? <select className="sm" style={{ width: 'auto' }} value={it.assigneeId ?? ''} onChange={(e) => run((st, cx) => wf.assign(st, cx, me.id, it.id, e.target.value))} aria-label="Assign reviewer">
                {reviewers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            : !mine && <button className="sm" onClick={() => run((st, cx) => wf.assign(st, cx, me.id, it.id, me.id))}>Take this item</button>}
        </div>
      </div>
      <div className="pad stack">
        <ErrorText error={error} />
        {[...blocking(v.precheck), ...needsHuman(v.precheck)].map((f) => <FindingReview key={f.key} it={it} v={v} f={f} run={run} onFocus={onFocus} />)}
        {adv.slice(0, showAll ? adv.length : s.settings.advisoryCap).map((f) => <FindingReview key={f.key} it={it} v={v} f={f} run={run} onFocus={onFocus} />)}
        {!showAll && adv.length > s.settings.advisoryCap && <button className="ghost sm" onClick={() => setShowAll(true)}>Show {plural(adv.length - s.settings.advisoryCap, 'more judgment call')}</button>}
        {v.precheck.findings.length === 0 && <Notice tone="good">No automated findings on this version.</Notice>}

        {v.review.added.map((a) => (
          <div key={a.id} className="finding added">
            <Kind kind="added" />
            <div className="ttl">{c.ref.reasons.find((r) => r.id === a.reasonId)?.title}</div>
            {a.quote && <Quote text={a.quote} />}
            <div className="fix">{a.note}</div>
            <div className="acts"><span className="small faint">{wf.userById(s, a.by).name} · {ago(a.at)}</span><button className="ghost sm" onClick={() => run((st, cx) => wf.removeAddedFinding(st, cx, me.id, it.id, a.id))}>Remove</button></div>
          </div>
        ))}
        <Reveal label="+ Add a finding the checks missed" className="ghost sm">
          {(close) => <AddFinding reasons={problemReasons} onSave={(reasonId, note, quote) => run((st, cx) => wf.addFinding(st, cx, me.id, it.id, reasonId, note, quote)) && close()} onCancel={close} />}
        </Reveal>

        <hr className="soft" />
        <h3>Human checklist <span className="faint small">({human.filter((h) => v.review.checklist[h.id]).length}/{human.length})</span></h3>
        <div>
          {human.map((h) => (
            <label key={h.id} className="check">
              <input type="checkbox" checked={!!v.review.checklist[h.id]} onChange={(e) => run((st, cx) => wf.setChecklist(st, cx, me.id, it.id, h.id, e.target.checked))} />
              <span>{h.title} <span className="faint small">{h.citation}</span></span>
            </label>
          ))}
        </div>
        {v.precheck.autoChecks.length > 0 && (
          <details>
            <summary>{plural(v.precheck.autoChecks.filter((a) => a.status === 'pass').length, 'automated check')} passed</summary>
            {v.precheck.autoChecks.map((a) => <div key={a.criterionId} className="small" style={{ padding: '2px 0' }}>{a.status === 'pass' ? <span className="tone-good">✓</span> : <span className="faint">-</span>} {a.criterionId} {a.title} <span className="faint">{a.message}</span></div>)}
          </details>
        )}

        <hr className="soft" />
        <h3>Decision</h3>
        {blockers.length > 0 && <div className="small muted stack tight">{blockers.map((b) => <div key={b}>· {b}</div>)}</div>}
        {wf.needsSecondApproval(it) && blockers.length === 0 && <Notice tone="serious">A blocking finding was dismissed, so a compliance lead must co-sign this approval.</Notice>}
        <div className="row">
          <ApproveButton it={it} disabled={blockers.length > 0} run={run} />
          <Reveal label="Request changes" className="primary">
            {(close) => <RequestChanges it={it} v={v} onSend={(msg) => run((st, cx) => wf.requestChanges(st, cx, me.id, it.id, msg)) && close()} onCancel={close} />}
          </Reveal>
        </div>
        <div className="row">
          <Reveal label="Escalate…" className="sm">
            {(close) => <Escalate onSend={(to, q) => run((st, cx) => wf.escalate(st, cx, me.id, it.id, to, q)) && close()} onCancel={close} />}
          </Reveal>
          <Reveal label="Reject…" className="sm danger">
            {(close) => <Reject reasons={problemReasons} onSend={(rid, note) => run((st, cx) => wf.reject(st, cx, me.id, it.id, rid, note)) && close()} onCancel={close} />}
          </Reveal>
        </div>
      </div>
    </div>
  );
}

function FindingReview({ it, v, f, run, onFocus }: { it: Submission; v: Version; f: Finding; run: (fn: Parameters<typeof act>[0]) => boolean; onFocus: (k?: string) => void }) {
  const { s, me } = useStore();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState<DismissReason>('false_match');
  const [note, setNote] = useState('');
  if (!me) return null;
  const d = v.review.dispositions[f.key];
  const resp = v.responses[f.key];
  const norm = f.featureId ? teamNorm(s, f.featureId, it.product) : undefined;
  return (
    <div className={`finding ${f.kind}${d ? ' resolved' : ''}`} onMouseEnter={() => onFocus(f.key)} onMouseLeave={() => onFocus(undefined)}>
      <div className="row between"><Kind kind={f.kind} />{f.criterionId && <span className="small faint">{f.criterionId}</span>}</div>
      <div className="ttl">{f.title}</div>
      {f.evidence.slice(0, 2).map((e, i) => <Quote key={i} text={e.quote} />)}
      <div className="fix">{f.message}</div>
      {f.citation && <div className="small faint">{f.citation}</div>}
      {resp && <div className="req"><b>Requester's explanation:</b> {resp.note}</div>}
      {norm && norm.n >= 5 && <div className="small muted" style={{ marginTop: 4 }}>Team history: accepted as written in {norm.accepted} of {norm.n} similar items ({Math.round((norm.rate ?? 0) * 100)}%).</div>}
      {d ? (
        <div className="decided row">
          <span className={d.status === 'confirmed' ? 'tone-critical' : 'tone-good'}>{d.status === 'confirmed' ? '✓ Confirmed: must change' : `✓ Dismissed: ${DISMISS_REASONS[d.reason!]}`}</span>
          <span className="faint small">{wf.userById(s, d.by).name}{d.carriedFrom ? ` · carried over from v${d.carriedFrom} (text unchanged)` : ` · ${ago(d.at)}`}</span>
          {d.note && <span className="small">Note: {d.note}</span>}
          <button className="ghost sm" onClick={() => run((st, cx) => wf.disposeFinding(st, cx, me.id, it.id, f.key, 'clear'))}>Undo</button>
        </div>
      ) : dismissing ? (
        <div className="stack tight" style={{ marginTop: 8 }}>
          <select value={reason} onChange={(e) => setReason(e.target.value as DismissReason)}>{Object.entries(DISMISS_REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="text" placeholder={f.kind === 'blocking' ? 'Why (required for a blocking finding)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row"><button className="sm" onClick={() => run((st, cx) => wf.disposeFinding(st, cx, me.id, it.id, f.key, 'dismissed', reason, note)) && setDismissing(false)}>Dismiss</button><button className="ghost sm" onClick={() => setDismissing(false)}>Cancel</button></div>
          {f.kind === 'blocking' && <span className="small muted">Dismissing a blocking finding means a lead must co-sign the approval.</span>}
        </div>
      ) : (
        <div className="acts">
          <button className="sm" onClick={() => run((st, cx) => wf.disposeFinding(st, cx, me.id, it.id, f.key, 'confirmed'))}>{f.kind === 'advisory' ? 'Ask for a change' : 'Confirm'}</button>
          <button className="sm" onClick={() => setDismissing(true)}>{f.kind === 'advisory' ? 'Fine as written' : 'Dismiss…'}</button>
        </div>
      )}
    </div>
  );
}

function ApproveButton({ it, disabled, run }: { it: Submission; disabled: boolean; run: (fn: Parameters<typeof act>[0]) => boolean }) {
  const { s, me } = useStore();
  const [open, setOpen] = useState(false);
  const [conditions, setConditions] = useState('');
  const [expires, setExpires] = useState(addMonths(todayIso(), s.settings.approvalValidityMonths));
  if (!me) return null;
  if (!open) return <button className="good" disabled={disabled} onClick={() => setOpen(true)}>Approve…</button>;
  return (
    <div className="card pad stack" style={{ width: '100%' }}>
      <div className="small">Approving version {wf.latest(it)!.n}. The approval attaches to this exact text and files (content hash) and records today's rules version.</div>
      <label className="field"><span>Conditions <span className="hint">optional, e.g. “Meta placements only”</span></span><input type="text" value={conditions} onChange={(e) => setConditions(e.target.value)} /></label>
      <label className="field"><span>Approval expires</span><input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
      <div className="row"><button className="good" onClick={() => run((st, cx) => wf.approve(st, cx, me.id, it.id, { conditions, expiresOn: expires })) && setOpen(false)}>{wf.needsSecondApproval(it) ? 'Approve and send for second approval' : conditions.trim() ? 'Approve with conditions' : 'Approve'}</button><button className="ghost" onClick={() => setOpen(false)}>Cancel</button></div>
    </div>
  );
}

function RequestChanges({ it, v, onSend, onCancel }: { it: Submission; v: Version; onSend: (m: string) => void; onCancel: () => void }) {
  const [msg, setMsg] = useState('');
  const confirmed = v.precheck.findings.filter((f) => v.review.dispositions[f.key]?.status === 'confirmed');
  return (
    <>
      <div className="small">The requester gets every confirmed finding ({confirmed.length}) and every finding you added ({v.review.added.length}), with quotes. Add a message if useful.</div>
      <textarea value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={`Message to ${it.title ? 'the requester' : 'requester'}`} />
      <div className="row"><button className="primary" onClick={() => onSend(msg)}>Send back to requester</button><button className="ghost" onClick={onCancel}>Cancel</button></div>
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
          {['hard', 'judgment', 'process'].map((k) => <optgroup key={k} label={k === 'hard' ? 'Checklist rule' : k === 'judgment' ? 'Judgment call' : 'Process / presentation'}>{reasons.filter((r) => r.kind === k).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</optgroup>)}
        </select>
      </label>
      <label className="field"><span>Quote from the copy <span className="hint">optional; must match the text exactly</span></span><input type="text" value={quote} onChange={(e) => setQuote(e.target.value)} /></label>
      <label className="field"><span>What needs to change</span><textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="small muted">Findings you add are counted as “missed by automation” and feed the suggested-rules list.</div>
      <div className="row"><button className="primary sm" onClick={() => onSave(reasonId, note, quote || undefined)}>Add finding</button><button className="ghost sm" onClick={onCancel}>Cancel</button></div>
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
      <div className="row"><button className="primary sm" onClick={() => onSend(to, q)}>Escalate</button><button className="ghost sm" onClick={onCancel}>Cancel</button></div>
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
      <div className="row"><button className="danger sm" onClick={() => onSend(rid, note)}>Reject</button><button className="ghost sm" onClick={onCancel}>Cancel</button></div>
    </>
  );
}

function SecondApprovalPanel({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState('');
  if (!me) return null;
  const v = wf.latest(it)!;
  const p = it.pendingDecision!;
  const dismissed = blocking(v.precheck).filter((f) => v.review.dispositions[f.key]?.status === 'dismissed');
  const run = (fn: Parameters<typeof act>[0]) => { const r = act(fn); setError(r.ok ? undefined : r.error); };
  return (
    <div className="card pad stack">
      <h2>Second approval</h2>
      <div className="small">{wf.userById(s, p.by).name} approved version {p.version} {ago(p.at)}{p.conditions ? ` with conditions: ${p.conditions}` : ''}. These blocking findings were dismissed:</div>
      {dismissed.map((f) => {
        const d = v.review.dispositions[f.key];
        return (
          <div key={f.key} className="finding blocking">
            <div className="ttl">{f.criterionId} · {f.title}</div>
            {f.evidence.slice(0, 1).map((e, i) => <Quote key={i} text={e.quote} />)}
            {v.responses[f.key] && <div className="req"><b>Requester:</b> {v.responses[f.key].note}</div>}
            <div className="small" style={{ marginTop: 6 }}><b>{wf.userById(s, d.by).name}</b> dismissed it as {DISMISS_REASONS[d.reason!].toLowerCase()}. Note: {d.note}</div>
          </div>
        );
      })}
      <ErrorText error={error} />
      {me.role === 'lead' ? (
        <>
          <div className="row"><button className="good" disabled={p.by === me.id} onClick={() => run((st, c) => wf.secondApprove(st, c, me.id, it.id))}>Give second approval</button>{p.by === me.id && <span className="small muted">You gave the first approval; another lead must co-sign.</span>}</div>
          <div className="row"><input type="text" placeholder="Why not (sent back to the reviewer)" value={note} onChange={(e) => setNote(e.target.value)} /><button className="sm danger" onClick={() => run((st, c) => wf.declineSecondApproval(st, c, me.id, it.id, note))}>Decline</button></div>
        </>
      ) : <div className="small muted">Waiting for a compliance lead.</div>}
    </div>
  );
}

function EscalationPanel({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string>();
  if (!me) return null;
  const e = it.escalations.find((x) => !x.resolvedAt)!;
  const run = (fn: Parameters<typeof act>[0]) => { const r = act(fn); setError(r.ok ? undefined : r.error); };
  return (
    <div className="card pad stack">
      <h2>Escalated to {e.to === 'legal' ? 'legal' : 'fair lending'}</h2>
      <div className="small">{wf.userById(s, e.requestedBy).name} asked {ago(e.requestedAt)} · answer due {fmtDate(e.dueBy, true)}</div>
      <div className="quote" style={{ padding: '8px 10px', background: '#f6f7f9', borderRadius: 6 }}>{e.question}</div>
      {me.role === 'legal' ? (
        <>
          <textarea placeholder="Your answer (recorded on the item)" value={answer} onChange={(ev) => setAnswer(ev.target.value)} />
          <ErrorText error={error} />
          <div className="row"><button className="good" onClick={() => run((st, c) => wf.resolveEscalation(st, c, me.id, it.id, 'cleared', answer))}>Cleared</button><button className="danger" onClick={() => run((st, c) => wf.resolveEscalation(st, c, me.id, it.id, 'not_cleared', answer))}>Not cleared</button></div>
        </>
      ) : <div className="small muted">The review continues when legal answers. Approval is blocked until then.</div>}
    </div>
  );
}

function SpotCheckPanel({ it }: { it: Submission }) {
  const { me } = useStore();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  if (!me) return null;
  const run = (fn: Parameters<typeof act>[0]) => { const r = act(fn); setError(r.ok ? undefined : r.error); };
  return (
    <div className="card pad stack">
      <h2>Spot check</h2>
      <div className="small">This item was approved automatically as an exact match to template {it.templateId}. It was picked at random for a check of the partner fields and the landing page.</div>
      <ErrorText error={error} />
      <div className="row">
        <button className="good" onClick={() => run((st, c) => wf.resolveSpotCheck(st, c, me.id, it.id, true, ''))}>Looks right</button>
        <input type="text" style={{ maxWidth: 360 }} placeholder="What's wrong (withdraws the approval)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="danger" onClick={() => run((st, c) => wf.resolveSpotCheck(st, c, me.id, it.id, false, note))}>Withdraw approval</button>
      </div>
    </div>
  );
}

function FindingsReadOnly({ it, v, onFocus }: { it: Submission; v: Version; onFocus: (k?: string) => void }) {
  const { s } = useStore();
  const c = ctx();
  if (!v.precheck.findings.length && !v.review.added.length) return <div className="card pad"><h2>Findings</h2><div className="small muted">No findings on version {v.n}.</div></div>;
  return (
    <div className="card pad stack">
      <h2>Findings on version {v.n}</h2>
      {v.precheck.findings.map((f) => {
        const d = v.review.dispositions[f.key];
        return (
          <div key={f.key} className={`finding ${f.kind}`} onMouseEnter={() => onFocus(f.key)} onMouseLeave={() => onFocus(undefined)}>
            <Kind kind={f.kind} />
            <div className="ttl">{f.criterionId ? `${f.criterionId} · ` : ''}{f.title}</div>
            {f.evidence.slice(0, 1).map((e, i) => <Quote key={i} text={e.quote} />)}
            {v.responses[f.key] && <div className="req"><b>Requester's explanation:</b> {v.responses[f.key].note}</div>}
            {d && <div className="decided small">{d.status === 'confirmed' ? <span className="tone-critical">Change requested</span> : <span className="tone-good">Accepted: {DISMISS_REASONS[d.reason!]}</span>} <span className="faint">· {wf.userById(s, d.by).name}</span>{d.note && <> · Note: {d.note}</>}</div>}
          </div>
        );
      })}
      {v.review.added.map((a) => <div key={a.id} className="finding added"><Kind kind="added" /><div className="ttl">{c.ref.reasons.find((r) => r.id === a.reasonId)?.title}</div>{a.quote && <Quote text={a.quote} />}<div className="fix">{a.note}</div></div>)}
    </div>
  );
}

function RequesterPanel({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [error, setError] = useState<string>();
  const [launch, setLaunch] = useState(todayIso());
  if (!me) return null;
  const run = (fn: Parameters<typeof act>[0]) => { const r = act(fn); setError(r.ok ? undefined : r.error); };
  const v = wf.latest(it);
  const dec = wf.currentDecision(it);
  const name = (id?: string) => (id ? wf.userById(s, id).name : 'compliance');
  let body;
  switch (it.status) {
    case 'draft':
      body = <><div className="small">Not submitted yet.</div><div><a className="btn primary" href={href(`/new?draft=${it.id}`)}>Continue editing</a></div></>; break;
    case 'submitted': case 'in_review':
      body = <><div>With <b>{name(it.assigneeId)}</b>{it.status === 'submitted' ? ', waiting to be picked up' : ', in review'}. Decision due <b>{fmtDate(it.dueBy, true)}</b>.</div><div><button className="sm danger" onClick={() => { if (confirm('Withdraw this item from review?')) run((st, c) => wf.withdraw(st, c, me.id, it.id)); }}>Withdraw</button></div></>; break;
    case 'escalated':
      body = <div>Compliance asked {it.escalations.at(-1)?.to === 'legal' ? 'legal' : 'fair lending'} a question. Answer due {fmtDate(it.escalations.at(-1)?.dueBy, true)}; the review continues after that.</div>; break;
    case 'pending_second_approval':
      body = <div>Approved by {name(it.pendingDecision?.by)}; waiting for a second sign-off from a compliance lead.</div>; break;
    case 'changes_requested': {
      const latestReq = [...it.comments].reverse().find((c) => !c.internal && c.version === v?.n && wf.isCompliance(wf.userById(s, c.authorId)));
      body = <><Notice tone="warning">Changes requested on version {v?.n}.</Notice>{latestReq && <div className="comment"><div className="meta">{name(latestReq.authorId)} · {ago(latestReq.at)}</div><div className="body">{latestReq.text}</div></div>}<div><a className="btn primary" href={href(`/item/${it.id}/revise`)}>Revise and resubmit</a></div></>;
      break;
    }
    case 'approved': case 'approved_with_conditions':
      body = (
        <>
          <Notice tone="good">Version {dec?.version} approved{dec?.basis === 'template_match' ? ' automatically (exact template match)' : ` by ${name(dec?.by)}`}{dec?.secondApproval ? ` and ${name(dec.secondApproval.by)}` : ''}. Expires {fmtDate(dec?.expiresOn)}.{dec?.conditions && <><br /><b>Conditions:</b> {dec.conditions}</>}</Notice>
          {it.reReview && <div><a className="btn primary" href={href(`/item/${it.id}/revise`)}>Submit an update</a></div>}
          {it.launchedAt ? <div className="small">Live since {fmtDate(it.launchedAt)}. Publish only the approved version.</div> : (
            <div className="row"><span className="small">Went live on</span><input type="date" style={{ width: 160 }} value={launch} onChange={(e) => setLaunch(e.target.value)} /><button className="sm" onClick={() => run((st, c) => wf.markLaunched(st, c, me.id, it.id, launch))}>Mark as live</button></div>
          )}
          <div><button className="sm" onClick={() => { if (confirm('Mark this as taken down?')) run((st, c) => wf.retire(st, c, me.id, it.id)); }}>Taken down</button></div>
        </>
      ); break;
    case 'rejected':
      body = <div>Rejected by {name(dec?.by)}: {dec?.note}</div>; break;
    default:
      body = <div className="small muted">{it.status === 'withdrawn' ? 'Withdrawn.' : 'Taken down.'}</div>;
  }
  return <div className="card pad stack"><h2>Status</h2><ErrorText error={error} />{body}</div>;
}

function DecisionRecords({ it }: { it: Submission }) {
  const { s } = useStore();
  const name = (id?: string) => (id ? wf.userById(s, id).name : '');
  return (
    <div className="card pad stack tight">
      <h2>Decision record</h2>
      {it.decisions.map((d, i) => (
        <div key={i} className="small" style={{ borderTop: i ? '1px solid var(--line)' : undefined, paddingTop: i ? 8 : 0 }}>
          <div><b>{d.outcome === 'rejected' ? 'Rejected' : d.outcome === 'approved_with_conditions' ? 'Approved with conditions' : 'Approved'}</b> · version {d.version} · {fmtDateTime(d.at)} · {d.basis === 'template_match' ? `exact match to ${d.templateId}` : name(d.by)}{d.secondApproval && `, co-signed by ${name(d.secondApproval.by)}`}</div>
          {d.conditions && <div>Conditions: {d.conditions}</div>}
          {d.note && <div className="muted">{d.note}</div>}
          {d.expiresOn && <div>Expires {fmtDate(d.expiresOn)}</div>}
          <div className="faint">Rules <span className="mono">{d.referenceVersion}</span> · content <span className="mono">{d.contentHash.slice(0, 16)}…</span></div>
        </div>
      ))}
    </div>
  );
}

function Conversation({ it }: { it: Submission }) {
  const { s, me } = useStore();
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState<string>();
  if (!me) return null;
  const staff = wf.isCompliance(me) || me.role === 'legal';
  const shown = it.comments.filter((c) => staff || !c.internal);
  return (
    <div className="card pad stack">
      <h2>Conversation</h2>
      {shown.length === 0 && <div className="small muted">No messages yet. Questions go here instead of email, so they stay with the item.</div>}
      {shown.map((c) => (
        <div key={c.id} className={`comment${c.internal ? ' internal' : ''}`}>
          <div className="meta">{wf.userById(s, c.authorId).name} · v{c.version} · {fmtDateTime(c.at)}{c.internal && ' · internal note'}</div>
          <div className="body">{c.text}</div>
        </div>
      ))}
      {it.status !== 'draft' && (
        <>
          <textarea placeholder={staff ? 'Message the requester, or write an internal note' : 'Message your reviewer'} value={text} onChange={(e) => setText(e.target.value)} />
          <ErrorText error={error} />
          <div className="row">
            <button className="sm" onClick={() => { const r = act((st, c) => wf.comment(st, c, me.id, it.id, text, internal)); if (r.ok) { setText(''); setError(undefined); } else setError(r.error); }}>{internal ? 'Add internal note' : 'Send'}</button>
            {staff && <label className="row small"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal (compliance and legal only)</label>}
          </div>
        </>
      )}
    </div>
  );
}

function History({ it }: { it: Submission }) {
  const { s } = useStore();
  const ev = s.events.filter((e) => e.itemId === it.id);
  return (
    <details className="card pad">
      <summary>History ({ev.length} events)</summary>
      <ul className="timeline">
        {ev.map((e) => <li key={e.id}><span className="when">{fmtDateTime(e.at)}</span><span><b>{wf.userById(s, e.actorId).name}</b> · {e.summary}</span></li>)}
      </ul>
    </details>
  );
}

