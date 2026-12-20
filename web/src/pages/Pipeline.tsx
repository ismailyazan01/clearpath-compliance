import { useCallback, useMemo, useState } from 'react';
import type { Submission } from '../../../src/review/model.js';
import { STAGE_HELP, STAGE_LABEL, STAGES, type Source, type Stage } from '../../../src/review/pipeline.js';
import { businessDate, businessDaysBetween } from '../../../src/review/time.js';
import { isCompliance, userById, visibleItems } from '../../../src/review/workflow.js';
import { useStore } from '../store';
import { query } from '../router';
import { ActivityFeed, PERIODS, PipelineFlow, type PipelineView, type Selection } from '../components/Pipeline';
import { CardRow, FIELDS, type Field } from '../components/ItemCards';
import { Odds, useChain } from '../components/Odds';
import { Lozenge, PageHead, Panel, Person, STAGE_TONE, Seg } from '../components/ui';
import { fmtDate, fmtDateTime, plural, todayIso } from '../lib/format';

const OPEN: Stage[] = ['draft', 'queue', 'review', 'escalated', 'second', 'changes'];

export function PipelinePage() {
  const { s, me } = useStore();
  const items = useMemo(() => (me ? visibleItems(s, me) : []), [s, me]);
  const [days, setDays] = useState(30);
  const [sel, setSel] = useState<Selection>(() => {
    const q = query().get('stage') as Source | null;
    if (q && (q === 'new' || STAGES.includes(q as Stage))) return { kind: 'stage', stage: q };
    return { kind: 'stage', stage: !me ? 'queue' : me.role === 'legal' ? 'escalated' : isCompliance(me) ? 'queue' : 'changes' };
  });
  const [view, setView] = useState<PipelineView>();
  const onView = useCallback((v: PipelineView) => setView(v), []);
  // Moves that arrive while the page is open are highlighted in the feed.
  const [openedAt] = useState(() => s.events.reduce((m, e) => Math.max(m, e.id), 0));
  const odds = useChain(s, items, days);
  if (!me) return null;

  const tz = s.settings.timeZone;
  const today = todayIso();
  const shownDay = view?.cursor !== undefined ? businessDate(new Date(view.cursor).toISOString(), tz) : today;
  const byId = new Map(items.map((i) => [i.id, i]));
  const moves = view?.moves ?? [];
  const fresh = new Set(moves.filter((t) => (t.eventId ?? 0) > openedAt).map((t) => `${t.itemId}-${t.at}-${t.to}`));

  // The items behind the selection, with the time that puts them there.
  let list: { it: Submission; at: string }[] = [];
  if (view && sel.kind === 'stage' && sel.stage === 'new') {
    list = moves.filter((t) => t.from === 'new').map((t) => ({ it: byId.get(t.itemId)!, at: t.at })).reverse();
  } else if (view && sel.kind === 'stage') {
    for (const [id, w] of view.where) if (w.stage === sel.stage) list.push({ it: byId.get(id)!, at: w.since });
    list.sort((a, b) => (OPEN.includes(sel.stage as Stage) ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)));
  } else if (view && sel.kind === 'flow') {
    const seen = new Set<string>();
    for (const t of [...moves].reverse()) {
      if (t.from !== sel.from || t.to !== sel.to || seen.has(t.itemId)) continue;
      seen.add(t.itemId);
      list.push({ it: byId.get(t.itemId)!, at: t.at });
    }
  }
  list = list.filter((x) => x.it);
  const when = new Map(list.map((x) => [x.it.id, x.at]));
  const actor = new Map(sel.kind === 'flow' ? moves.filter((t) => t.from === sel.from && t.to === sel.to).map((t) => [t.itemId, t.actorId]) : []);

  const status: Field = { ...FIELDS.status(), label: view?.cursor !== undefined ? 'Status now' : 'Status' };
  const since = (label: string, withDays: boolean): Field => ({
    label,
    value: (it) => {
      const at = when.get(it.id);
      if (!at) return <span className="faint">-</span>;
      const n = businessDaysBetween(businessDate(at, tz), shownDay);
      return withDays ? <>{fmtDate(at)}<span className="faint">, {n === 0 ? 'today' : plural(n, 'business day')}</span></> : fmtDate(at);
    },
  });
  let fields: Field[];
  if (sel.kind === 'flow') fields = [status, since('Moved', false), { label: 'By', value: (it) => { const a = actor.get(it.id); return a ? <Person user={userById(s, a)} /> : <span className="faint">Automatic</span>; } }, FIELDS.round(), FIELDS.expires()];
  else if (sel.stage === 'new') fields = [status, since('Entered', false), FIELDS.requester(s), FIELDS.round(), FIELDS.expires()];
  else if (sel.stage === 'closed') fields = [status, since('Closed', false), FIELDS.assignee(s), FIELDS.round(), FIELDS.expires()];
  else if (sel.stage === 'approved' || sel.stage === 'live') fields = [status, since(sel.stage === 'live' ? 'Live since' : 'Approved', true), FIELDS.assignee(s), FIELDS.round(), FIELDS.expires()];
  else fields = [status, since('In this stage', true), FIELDS.due(), FIELDS.assignee(s), FIELDS.round(), FIELDS.expires()];

  const period = `the last ${plural(days, 'day')}`;
  const title = sel.kind === 'flow'
    ? <><Lozenge tone={STAGE_TONE[sel.from]}>{STAGE_LABEL[sel.from]}</Lozenge><span className="faint" aria-hidden>to</span><Lozenge tone={STAGE_TONE[sel.to]}>{STAGE_LABEL[sel.to]}</Lozenge></>
    : <Lozenge tone={STAGE_TONE[sel.stage]}>{STAGE_LABEL[sel.stage]}</Lozenge>;
  const help = sel.kind === 'flow' ? `Items that made this move in ${period}, latest first.`
    : sel.stage === 'new' ? `Items that entered the pipeline in ${period}, latest first.`
      : `${STAGE_HELP[sel.stage]}${view?.cursor !== undefined ? ` on ${fmtDateTime(new Date(view.cursor).toISOString())}` : ''}. ${OPEN.includes(sel.stage) ? 'Longest waiting first.' : 'Latest first.'}`;

  const requesterSide = !isCompliance(me) && me.role !== 'legal';
  return (
    <div className="stack loose">
      <PageHead title="Pipeline" lede={requesterSide
        ? 'Where each of your items is in review, and how items moved between stages. It updates as people act.'
        : 'Where every item is in review, and how items moved between stages. Built from the audit log, and it updates as people act.'}>
        <Seg label="Period" value={days} onChange={setDays} options={PERIODS} />
      </PageHead>
      <Panel>
        <PipelineFlow items={items} days={days} selection={sel} onSelect={setSel} onView={onView} odds={odds} />
      </Panel>
      <div className="pipeline-bottom">
        <Panel>
          <div className="section-head" style={{ marginBottom: 4 }}>
            <h2 className="row" style={{ gap: 8 }}>{title}<span className="badge">{list.length}</span></h2>
          </div>
          <p className="muted" style={{ marginTop: -8 }}>{help}</p>
          <Odds fit={odds} stage={sel.kind === 'flow' ? sel.from : sel.stage} to={sel.kind === 'flow' ? sel.to : undefined} />
          <CardRow key={JSON.stringify(sel)} items={list.map((x) => x.it)} fields={fields} s={s} label="Items in the selection" empty="No items here" />
        </Panel>
        <Panel title={view?.cursor !== undefined ? 'Replayed moves' : 'Latest moves'}>
          <ActivityFeed moves={moves} fresh={fresh} limit={8} />
        </Panel>
      </div>
    </div>
  );
}
