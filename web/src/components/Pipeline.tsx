// The review pipeline drawn as stages and the flows between them, live.
// Stages are cards; a flow is a curve whose thickness is the number of moves in the period, with
// dots running along it in the direction of travel. When anyone acts on an item (in this tab or
// another one), a dot travels the move and the stage it lands in pulses. Replay runs the period's
// audit log back through the same picture.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ReviewState, Submission } from '../../../src/review/model.js';
import { STAGE_HELP, STAGE_LABEL, STAGES, stageOf, transitions, type Flow, type Source, type Stage, type Transition } from '../../../src/review/pipeline.js';
import { addCalendarDays, businessDate, businessDaysBetween, businessTime } from '../../../src/review/time.js';
import { SYSTEM, userById } from '../../../src/review/workflow.js';
import { useStore } from '../store';
import { href } from '../router';
import { ago, fmtDate, fmtDateTime, num, plural, todayIso } from '../lib/format';
import { Avatar, Lozenge, STAGE_TONE, TONE_MARK } from './ui';
import { Icon } from './icons';
import { prob, range } from '../lib/prob';
import type { ChainFit } from '../../../src/review/probability.js';

// ---------------------------------------------------------------- Geometry

const W = 1240, H = 500, NW = 144, NH = 80;
const ROW = { top: 116, mid: 260, bot: 392 };
const BAR = { x: 24, y: 456, w: 1192, h: 36 };
type Node = Exclude<Source, 'closed'>;
type Pt = [number, number];
interface Curve { a: Pt; c1: Pt; c2: Pt; b: Pt }

const POS: Record<Node, Pt> = {
  new: [84, ROW.mid], queue: [280, ROW.mid], review: [500, ROW.mid], escalated: [500, ROW.top], second: [690, ROW.top],
  approved: [850, ROW.mid], live: [1080, ROW.mid], draft: [160, ROW.bot], changes: [390, ROW.bot],
};
const NODES = Object.keys(POS) as Node[];

function port(n: Node, side: 'l' | 'r' | 't' | 'b', off = 0): Pt {
  const [x, y] = POS[n];
  if (side === 'l') return [x - NW / 2, y + off];
  if (side === 'r') return [x + NW / 2, y + off];
  if (side === 't') return [x + off, y - NH / 2];
  return [x + off, y + NH / 2];
}
const bar = (x: number): Pt => [x, BAR.y];
const C = (a: Pt, c1: Pt, c2: Pt, b: Pt): Curve => ({ a, c1, c2, b });
const hz = (a: Pt, b: Pt) => { const k = Math.max(24, Math.abs(b[0] - a[0]) / 2), d = Math.sign(b[0] - a[0]) || 1; return C(a, [a[0] + d * k, a[1]], [b[0] - d * k, b[1]], b); };
const vt = (a: Pt, b: Pt) => { const k = Math.max(16, Math.abs(b[1] - a[1]) / 2), d = Math.sign(b[1] - a[1]) || 1; return C(a, [a[0], a[1] + d * k], [b[0], b[1] - d * k], b); };

/** Hand-placed routes for the moves the workflow allows, so curves pass between stages, not through them. */
const ROUTES: Record<string, () => Curve> = {
  'new>queue': () => hz(port('new', 'r'), port('queue', 'l')),
  'new>draft': () => vt(port('new', 'b'), port('draft', 't', -40)),
  'draft>queue': () => vt(port('draft', 't', 40), port('queue', 'b', -40)),
  'queue>review': () => hz(port('queue', 'r'), port('review', 'l')),
  'review>changes': () => vt(port('review', 'b', -40), port('changes', 't', 40)),
  'changes>queue': () => vt(port('changes', 't', -40), port('queue', 'b', 40)),
  'review>escalated': () => vt(port('review', 't', -14), port('escalated', 'b', -14)),
  'escalated>review': () => vt(port('escalated', 'b', 14), port('review', 't', 14)),
  'review>second': () => vt(port('review', 't', 48), port('second', 'b', -36)),
  'second>review': () => vt(port('second', 'b', -60), port('review', 't', 28)),
  'second>approved': () => vt(port('second', 'b', 36), port('approved', 't', -16)),
  'review>approved': () => hz(port('review', 'r'), port('approved', 'l')),
  'queue>approved': () => C(port('queue', 't', 48), [420, 164], [700, 164], port('approved', 't', -48)),
  'approved>live': () => hz(port('approved', 'r'), port('live', 'l')),
  'approved>queue': () => C(port('approved', 't', 24), [874, -30], [296, -30], port('queue', 't', 16)),
  'live>queue': () => C(port('live', 't', 24), [1104, -60], [280, -60], port('queue', 't', -16)),
  'approved>changes': () => C(port('approved', 'b', -24), [826, 384], [600, 384], port('changes', 'r', -8)),
  'live>changes': () => C(port('live', 'b', -24), [1056, 404], [640, 404], port('changes', 'r', 12)),
  'draft>closed': () => vt(port('draft', 'b'), bar(160)),
  'queue>closed': () => vt(port('queue', 'b'), bar(280)),
  'changes>closed': () => vt(port('changes', 'b'), bar(390)),
  'review>closed': () => vt(port('review', 'b', 44), bar(544)),
  'escalated>closed': () => C(port('escalated', 'r', 16), [604, 132], [604, 300], bar(604)),
  'second>closed': () => vt(port('second', 'b'), bar(690)),
  'approved>closed': () => vt(port('approved', 'b', 24), bar(874)),
  'live>closed': () => vt(port('live', 'b', 24), bar(1104)),
};

function route(from: Source, to: Stage): Curve {
  const r = ROUTES[`${from}>${to}`];
  if (r) return r();
  const f = from as Node;
  if (to === 'closed') return vt(port(f, 'b'), bar(POS[f][0]));
  const t = to as Node;
  const [ax, ay] = POS[f], [bx, by] = POS[t];
  if (Math.abs(bx - ax) >= Math.abs(by - ay)) return bx > ax ? hz(port(f, 'r'), port(t, 'l')) : hz(port(f, 'l'), port(t, 'r'));
  return by > ay ? vt(port(f, 'b'), port(t, 't')) : vt(port(f, 't'), port(t, 'b'));
}

const fmt = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
const pathOf = (c: Curve) => `M${fmt(c.a)} C${fmt(c.c1)} ${fmt(c.c2)} ${fmt(c.b)}`;
const at = (c: Curve, t: number): Pt => {
  const u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [w[0] * c.a[0] + w[1] * c.c1[0] + w[2] * c.c2[0] + w[3] * c.b[0], w[0] * c.a[1] + w[1] * c.c1[1] + w[2] * c.c2[1] + w[3] * c.b[1]];
};
function length(c: Curve) {
  let n = 0, p = c.a;
  for (let i = 1; i <= 24; i++) { const q = at(c, i / 24); n += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; }
  return n;
}
/** The curve stopped short of its end, so an arrowhead of `len` fits before the stage's edge. */
function trimmed(c: Curve, len: number): { body: Curve; tip: Pt; base: Pt; dir: Pt } {
  let dx = c.b[0] - c.c2[0], dy = c.b[1] - c.c2[1];
  if (Math.hypot(dx, dy) < 1) { dx = c.b[0] - c.c1[0]; dy = c.b[1] - c.c1[1]; }
  const m = Math.hypot(dx, dy) || 1, dir: Pt = [dx / m, dy / m];
  const base: Pt = [c.b[0] - dir[0] * len, c.b[1] - dir[1] * len];
  return { body: { ...c, c2: [c.c2[0] - dir[0] * len, c.c2[1] - dir[1] * len], b: base }, tip: c.b, base, dir };
}

const key = (f: { from: Source; to: Stage }) => `${f.from}>${f.to}`;
const label = (st: Source) => STAGE_LABEL[st];

// ---------------------------------------------------------------- Data

export const PERIODS: [number, string][] = [[7, '7 days'], [30, '30 days'], [90, '90 days']];
const OPEN: Stage[] = ['draft', 'queue', 'review', 'escalated', 'second', 'changes'];

/** The audit log as stage moves, recomputed when the state changes. */
export function useTransitions(s: ReviewState) {
  const today = todayIso();
  return useMemo(() => transitions(s, today), [s, today]);
}

function snapshot(moves: Transition[], ids: Set<string>, until: number) {
  const where = new Map<string, { stage: Stage; since: string }>();
  for (const t of moves) {
    if (Date.parse(t.at) > until) break;
    if (ids.has(t.itemId)) where.set(t.itemId, { stage: t.to, since: t.at });
  }
  return where;
}

function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const on = () => setM(mq.matches); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on); }, [q]);
  return m;
}

/** Re-render every `ms`, so "3 min ago" stays true while the page is open. */
export function useTick(ms = 30000) {
  const [, set] = useState(0);
  useEffect(() => { const id = window.setInterval(() => set((n) => n + 1), ms); return () => window.clearInterval(id); }, [ms]);
}

export type Selection = { kind: 'stage'; stage: Source } | { kind: 'flow'; from: Source; to: Stage };

export interface PipelineView {
  /** Where each item is, at the time shown. */
  where: Map<string, { stage: Stage; since: string }>;
  /** Moves from the start of the period to the time shown. */
  moves: Transition[];
  /** The replay cursor, or undefined when showing now. */
  cursor?: number;
}

// ---------------------------------------------------------------- The diagram

export function PipelineFlow({ items, days, selection, onSelect, onView, odds }: {
  items: Submission[]; days: number; selection: Selection; onSelect: (s: Selection) => void; onView: (v: PipelineView) => void;
  /** The probability model for the same items and period, for the chance of each move. */
  odds?: ChainFit;
}) {
  const { s } = useStore();
  const all = useTransitions(s);
  const tz = s.settings.timeZone;
  const today = todayIso();
  const ids = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const scoped = useMemo(() => all.filter((t) => ids.has(t.itemId)), [all, ids]);
  const fromDay = addCalendarDays(today, -days);
  const start = Date.parse(businessTime(fromDay, 0, 0, tz));
  const reduce = useMedia('(prefers-reduced-motion: reduce)');
  const [paused, setPaused] = useState(reduce);
  const [cursor, setCursor] = useState<number>();
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [hover, setHover] = useState<{ node?: Source; flow?: string; x?: number; y?: number }>({});
  const [table, setTable] = useState(false);
  const replaying = cursor !== undefined;
  const scopedMs = useMemo(() => scoped.map((t) => Date.parse(t.at)), [scoped]);

  // Where every item is at the time shown. Live, this equals each item's current status (tested).
  const where = useMemo(() => {
    if (!replaying) {
      const m = new Map<string, { stage: Stage; since: string }>();
      const since = new Map<string, string>();
      for (const t of scoped) since.set(t.itemId, t.at);
      for (const it of items) m.set(it.id, { stage: stageOf(it, today), since: since.get(it.id) ?? it.createdAt });
      return m;
    }
    return snapshot(scoped, ids, cursor!);
  }, [replaying, scoped, items, ids, cursor, today]);
  const moves = useMemo(() => scoped.filter((_, i) => scopedMs[i] >= start && (cursor === undefined || scopedMs[i] <= cursor)), [scoped, scopedMs, start, cursor]);
  const periodFlows = useMemo(() => tally(scoped.filter((_, i) => scopedMs[i] >= start)), [scoped, scopedMs, start]);
  const flows = useMemo(() => tally(moves), [moves]);
  const maxN = Math.max(1, ...periodFlows.map((f) => f.n));

  useEffect(() => { onView({ where, moves, cursor }); }, [where, moves, cursor, onView]);

  const counts = useMemo(() => {
    const c = Object.fromEntries(STAGES.map((st) => [st, { n: 0, overdue: 0, days: [] as number[] }])) as Record<Stage, { n: number; overdue: number; days: number[] }>;
    const day = cursor === undefined ? today : businessDate(new Date(cursor).toISOString(), tz);
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const [id, w] of where) {
      const x = c[w.stage];
      x.n++;
      if (!replaying) {
        const it = byId.get(id)!;
        const due = it.status === 'escalated' ? it.escalations.at(-1)?.dueBy : it.dueBy;
        if (due && due < day && OPEN.includes(w.stage)) x.overdue++;
      }
      if (w.stage !== 'closed') x.days.push(businessDaysBetween(businessDate(w.since, tz), day));
    }
    return c;
  }, [where, items, cursor, today, tz, replaying]);
  const entered = flows.filter((f) => f.from === 'new').reduce((n, f) => n + f.n, 0);

  // Geometry for every flow seen in the period, so curves don't come and go during a replay.
  const geo = useMemo(() => periodFlows.map((f) => {
    const c = route(f.from, f.to);
    return { k: key(f), from: f.from, to: f.to, c, len: length(c) };
  }), [periodFlows]);

  // The loops over the top only appear when an approved or live item goes back to the queue;
  // without them the space above the top row is empty, so the drawing starts lower.
  const crop = geo.some((g) => g.k === 'approved>queue' || g.k === 'live>queue') ? 0 : 60;
  const h = H - crop;

  // Scale the drawing to the width available; below 72% it scrolls sideways instead.
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.72, Math.min(1, el.clientWidth / W)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Live dots: one per move, flown along its curve when it happens.
  const paths = useRef(new Map<string, SVGPathElement>());
  const nodes = useRef(new Map<Source, HTMLElement>());
  const layer = useRef<SVGGElement>(null);
  const live = useRef(0);
  const fly = useCallback((t: Transition) => {
    const el = paths.current.get(key(t));
    const target = nodes.current.get(t.to);
    const pulse = () => { if (!target) return; target.classList.remove('pulse'); void target.offsetWidth; target.classList.add('pulse'); };
    if (!el || !layer.current || paused || live.current > 80) { pulse(); return; }
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('r', '5');
    dot.setAttribute('class', 'token');
    layer.current.appendChild(dot);
    live.current++;
    const total = el.getTotalLength(), t0 = performance.now(), dur = Math.min(1600, 500 + total);
    const step = (ts: number) => {
      const p = Math.min(1, (ts - t0) / dur), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const pt = el.getPointAtLength(total * e);
      dot.setAttribute('cx', String(pt.x));
      dot.setAttribute('cy', String(pt.y));
      if (p < 1) requestAnimationFrame(step);
      else { dot.remove(); live.current--; pulse(); }
    };
    requestAnimationFrame(step);
  }, [paused]);

  // New moves while watching live: fly them.
  const seen = useRef<number>(-1);
  useEffect(() => {
    const last = scoped.reduce((m, t) => Math.max(m, t.eventId ?? 0), 0);
    if (seen.current >= 0 && !replaying) for (const t of scoped) if ((t.eventId ?? 0) > seen.current) fly(t);
    seen.current = last;
  }, [scoped, replaying, fly]);

  // Replay: move the cursor through the period, about 24 seconds end to end at 1x, and fly each
  // move as the cursor passes it.
  const cur = useRef<number | undefined>(undefined);
  cur.current = cursor;
  useEffect(() => {
    if (!playing) return;
    const end = Date.now(), perTick = ((end - start) / 24000) * speed * 100;
    const id = window.setInterval(() => {
      const c = cur.current;
      if (c === undefined) return;
      const next = Math.min(end, c + perTick);
      let flown = 0;
      scopedMs.forEach((ms, i) => { if (ms > c && ms <= next && flown++ < 8) fly(scoped[i]); });
      cur.current = next;
      if (next >= end) { setPlaying(false); setCursor(undefined); } else setCursor(next);
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, speed, start, scoped, scopedMs, fly]);

  const selKey = selection.kind === 'flow' ? key(selection) : undefined;
  const focusNode = hover.node ?? (selection.kind === 'stage' ? selection.stage : undefined);
  const focusFlow = hover.flow ?? selKey;
  const lit = (g: { k: string; from: Source; to: Stage }) => (focusFlow ? g.k === focusFlow : focusNode ? g.from === focusNode || g.to === focusNode : false);
  const anyFocus = !!(focusFlow || focusNode);
  const nOf = new Map(flows.map((f) => [key(f), f.n]));
  const top = new Set([...flows].sort((a, b) => b.n - a.n).slice(0, 6).map(key));
  const width = (n: number) => 1.5 + 8.5 * Math.sqrt(n / maxN);
  const periodText = `in the last ${plural(days, 'day')}`;

  const tipFor = (x: number, y: number) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: x - r.left + wrap.current!.scrollLeft, y: y - r.top };
  };

  const stageButton = (st: Source, extra: ReactNode, cls = '') => {
    const pressed = selection.kind === 'stage' && selection.stage === st;
    const tone = STAGE_TONE[st];
    const pos = st === 'closed'
      ? { left: BAR.x, top: BAR.y, width: BAR.w, height: BAR.h }
      : { left: POS[st as Node][0] - NW / 2, top: POS[st as Node][1] - NH / 2, width: NW, height: NH };
    return (
      <button key={st} ref={(el) => { if (el) nodes.current.set(st, el); else nodes.current.delete(st); }}
        className={`stage ${cls}`} style={{ ...pos, '--accent': TONE_MARK[tone] } as CSSProperties} aria-pressed={pressed}
        onClick={() => onSelect({ kind: 'stage', stage: st })}
        onMouseEnter={() => setHover({ node: st })} onMouseLeave={() => setHover({})} onFocus={() => setHover({ node: st })} onBlur={() => setHover({})}
        title={st === 'new' ? 'Items that entered the pipeline in the period' : STAGE_HELP[st as Stage]}>
        {extra}
      </button>
    );
  };

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <span className={`live${replaying ? ' replay' : paused ? ' paused' : ''}`} aria-live="polite">
          {replaying ? `Replaying ${fmtDateTime(new Date(cursor).toISOString())}` : paused ? 'Live, motion paused' : 'Live'}
        </span>
        <span className="row">
          <button className="subtle" onClick={() => setPaused(!paused)} aria-pressed={paused}>{paused ? <Icon.Play /> : <Icon.Pause />}{paused ? 'Resume motion' : 'Pause motion'}</button>
          <button className="subtle" onClick={() => setTable(!table)}>{table ? 'Show diagram' : 'Show as table'}</button>
          <a className="button subtle" href={href('/pipeline/model')}><Icon.Model />Probability model</a>
        </span>
      </div>

      {table ? <FlowTable counts={counts} flows={flows} entered={entered} periodText={periodText} /> : (
        <div className="flow" ref={wrap} onMouseLeave={() => setHover({})}>
          <div style={{ width: W * scale, height: h * scale, position: 'relative', overflow: 'hidden' }}>
            <div className="flow-canvas" style={{ width: W, height: H, transform: `scale(${scale}) translateY(${-crop}px)` }}>
              <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img"
                aria-label={`Pipeline flows ${periodText}: ${flows.map((f) => `${label(f.from)} to ${label(f.to)} ${f.n}`).join(', ') || 'none'}`}>
                {geo.map((g) => {
                  const n = nOf.get(g.k) ?? 0;
                  if (!n) return null;
                  const w = width(n), tr = trimmed(g.c, 8), on = lit(g), dim = anyFocus && !on;
                  const half = Math.max(5, w / 2 + 2), px: Pt = [-tr.dir[1], tr.dir[0]];
                  return (
                    <g key={g.k}>
                      <path ref={(el) => { if (el) paths.current.set(g.k, el); else paths.current.delete(g.k); }} d={pathOf(g.c)} fill="none" stroke="none" />
                      <path className={`flow-edge${on ? ' on' : dim ? ' dim' : ''}`} d={pathOf(tr.body)} strokeWidth={w} />
                      <polygon className={`flow-arrow${on ? ' on' : dim ? ' dim' : ''}`}
                        points={`${fmt(tr.tip)} ${fmt([tr.base[0] + px[0] * half, tr.base[1] + px[1] * half])} ${fmt([tr.base[0] - px[0] * half, tr.base[1] - px[1] * half])}`} />
                    </g>
                  );
                })}
                {!paused && !replaying && geo.map((g) => {
                  const n = nOf.get(g.k) ?? 0;
                  if (!n) return null;
                  const k = Math.max(1, Math.min(4, Math.round((4 * n) / maxN))), dur = Math.max(2.5, g.len / 70);
                  return Array.from({ length: k }, (_, i) => (
                    <circle key={`${g.k}-${i}`} className="particle" r={2.5} opacity={anyFocus && !lit(g) ? 0.25 : 0.9}>
                      <animateMotion dur={`${dur.toFixed(2)}s`} repeatCount="indefinite" begin={`${(-(dur * i) / k).toFixed(2)}s`} path={pathOf(g.c)} />
                    </circle>
                  ));
                })}
                {geo.map((g) => {
                  const n = nOf.get(g.k) ?? 0;
                  if (!n || !(top.has(g.k) || lit(g))) return null;
                  const [x, y] = at(g.c, 0.5), text = String(n), w = 10 + text.length * 7;
                  return (
                    <g key={`l-${g.k}`} className={`flow-label${lit(g) ? ' on' : ''}`} transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`} aria-hidden>
                      <rect x={-w / 2} y={-10} width={w} height={20} rx={10} />
                      <text textAnchor="middle" y={4}>{text}</text>
                    </g>
                  );
                })}
                {geo.map((g) => {
                  const n = nOf.get(g.k) ?? 0;
                  if (!n) return null;
                  const desc = `${label(g.from)} to ${label(g.to)}: ${plural(n, 'move')} ${periodText}`;
                  return (
                    <path key={`h-${g.k}`} className="flow-hit" d={pathOf(g.c)} strokeWidth={Math.max(16, width(n) + 10)} tabIndex={0} role="button" aria-label={desc}
                      onMouseMove={(e) => setHover({ flow: g.k, ...tipFor(e.clientX, e.clientY) })}
                      onFocus={() => setHover({ flow: g.k, x: at(g.c, 0.5)[0] * scale, y: (at(g.c, 0.5)[1] - crop) * scale })} onBlur={() => setHover({})}
                      onClick={() => onSelect({ kind: 'flow', from: g.from, to: g.to })}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect({ kind: 'flow', from: g.from, to: g.to }); } }} />
                  );
                })}
                <g ref={layer} />
              </svg>
              {NODES.map((st) => {
                if (st === 'new') {
                  return stageButton('new', <><span className="name">New</span><span className="n">{entered}</span><span className="sub">{periodText.replace('in the last ', 'in ')}</span></>, 'source');
                }
                const c = counts[st as Stage];
                const med = c.days.length ? [...c.days].sort((a, b) => a - b)[Math.floor(c.days.length / 2)] : undefined;
                return stageButton(st, (
                  <>
                    <span className="name">{label(st)}</span>
                    <span className="n">{c.n}</span>
                    {c.overdue > 0
                      ? <span className="sub bad">{c.overdue} overdue</span>
                      : <span className="sub" title="Median time in this stage so far">{!c.n ? 'Empty' : med === undefined || med === 0 ? 'Today' : `${num(med, 0)} business ${med === 1 ? 'day' : 'days'}`}</span>}
                  </>
                ));
              })}
              {stageButton('closed', (
                <>
                  <span className="name">{label('closed')}</span>
                  <span className="n">{counts.closed.n}</span>
                  <span className="sub">+{flows.filter((f) => f.to === 'closed').reduce((n, f) => n + f.n, 0)} {periodText}. Rejected, withdrawn, taken down or expired.</span>
                </>
              ), 'sink')}
            </div>
          </div>
          {hover.flow && hover.x !== undefined && (() => {
            const f = flows.find((x) => key(x) === hover.flow);
            if (!f) return null;
            const from = f.from as string, to = f.to === 'live' ? 'approved' : f.to;
            const chance = odds?.states.includes(from) ? odds.step[from]?.[to] : undefined;
            return (
              <div className="flow-tip" style={{ left: Math.max(0, Math.min(hover.x + 14, (wrap.current?.scrollWidth ?? W) - 290)), top: (hover.y ?? 0) > h * scale * 0.6 ? (hover.y ?? 0) - (chance ? 104 : 84) : (hover.y ?? 0) + 14 }}>
                <span className="v">{plural(f.n, 'move')}</span>
                <span className="h">{label(f.from)} to {label(f.to)}</span>
                {chance && <span>Chance of this move from {label(f.from).toLowerCase()}: <b>{prob(chance.mean)}</b> <span className="faint">({range(chance)})</span></span>}
                <span className="faint">{periodText[0].toUpperCase() + periodText.slice(1)}. Click to list the items.</span>
              </div>
            );
          })()}
        </div>
      )}

      <div className="flow-foot">
        <div className="replay">
          {replaying ? (
            <>
              <button onClick={() => setPlaying(!playing)}>{playing ? <Icon.Pause /> : <Icon.Play />}{playing ? 'Pause' : 'Play'}</button>
              <input type="range" min={start} max={Date.now()} step={60000} value={cursor} aria-label="Replay time"
                onChange={(e) => { setPlaying(false); setCursor(Number(e.target.value)); }} />
              <span className="when">{fmtDateTime(new Date(cursor).toISOString())}</span>
              <div className="seg" role="group" aria-label="Replay speed">
                {[1, 2, 4].map((x) => <button key={x} aria-pressed={speed === x} onClick={() => setSpeed(x)}>{x}x</button>)}
              </div>
              <button className="subtle" onClick={() => { setPlaying(false); setCursor(undefined); }}>Back to live</button>
            </>
          ) : (
            <button onClick={() => { setCursor(start); setPlaying(true); }}><Icon.Play />Replay the last {plural(days, 'day')}</button>
          )}
        </div>
        <span className="small faint">Thicker lines carry more moves {periodText}. Dots run in the direction of travel. Select a stage or a line to list its items.</span>
      </div>
    </div>
  );
}

function tally(moves: Transition[]): Flow[] {
  const m = new Map<string, Flow>();
  for (const t of moves) {
    const k = key(t);
    const f = m.get(k) ?? { from: t.from, to: t.to, n: 0 };
    f.n++;
    m.set(k, f);
  }
  return [...m.values()];
}

function FlowTable({ counts, flows, entered, periodText }: { counts: Record<Stage, { n: number; overdue: number; days: number[] }>; flows: Flow[]; entered: number; periodText: string }) {
  return (
    <div className="halves">
      <div className="table">
        <table>
          <thead><tr><th>Stage</th><th className="num">Items now</th><th className="num">Overdue</th><th className="num">Typical business days in stage</th></tr></thead>
          <tbody>
            <tr><td>New {periodText}</td><td className="num">{entered}</td><td className="num faint">-</td><td className="num faint">-</td></tr>
            {STAGES.map((st) => {
              const c = counts[st];
              const med = c.days.length ? [...c.days].sort((a, b) => a - b)[Math.floor(c.days.length / 2)] : undefined;
              return <tr key={st}><td>{label(st)}</td><td className="num">{c.n}</td><td className={`num${c.overdue ? ' bad' : ''}`}>{c.overdue}</td><td className="num">{st === 'closed' || med === undefined ? '-' : med}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
      <div className="table">
        <table>
          <thead><tr><th>From</th><th>To</th><th className="num">Moves {periodText}</th></tr></thead>
          <tbody>{[...flows].sort((a, b) => b.n - a.n).map((f) => <tr key={key(f)}><td>{label(f.from)}</td><td>{label(f.to)}</td><td className="num">{f.n}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Activity feed

export function ActivityFeed({ moves, limit = 10, fresh }: { moves: Transition[]; limit?: number; fresh?: Set<string> }) {
  const { s } = useStore();
  useTick();
  const latest = moves.slice(-limit).reverse();
  if (!latest.length) return <p className="empty">No moves in this period</p>;
  return (
    <ul className="feed" aria-live="polite">
      {latest.map((t) => {
        const id = `${t.itemId}-${t.at}-${t.to}`;
        const who = t.expired ? undefined : t.actorId ? userById(s, t.actorId) : undefined;
        const item = s.items.find((i) => i.id === t.itemId);
        return (
          <li key={id} className={fresh?.has(id) ? 'fresh' : undefined}>
            {who ? <Avatar user={who} size={24} /> : <Avatar user={{ id: SYSTEM, name: 'Automatic' }} size={24} />}
            <div style={{ minWidth: 0 }}>
              <div className="small">
                <b>{t.expired ? 'Approval expired' : who?.name}</b>{' '}
                <a href={href(`/item/${t.itemId}`)}>{t.itemId}</a>
                <span className="faint"> {Date.now() - Date.parse(t.at) < 7 * 86400000 ? ago(t.at) : fmtDate(t.at)}</span>
              </div>
              {item?.title && <div className="small faint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</div>}
              <div className="move">
                <Lozenge tone={STAGE_TONE[t.from]}>{label(t.from)}</Lozenge><Icon.Arrow size={12} /><Lozenge tone={STAGE_TONE[t.to]}>{label(t.to)}</Lozenge>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- Compact views

/** The open stages in one line, each linking to the pipeline with that stage selected. */
export function StageStrip({ items, stages = ['queue', 'review', 'escalated', 'second', 'changes'] }: { items: Submission[]; stages?: Stage[] }) {
  const today = todayIso();
  const n = Object.fromEntries(STAGES.map((st) => [st, 0])) as Record<Stage, number>;
  for (const it of items) n[stageOf(it, today)]++;
  return (
    <nav className="strip" aria-label="Pipeline stages">
      {stages.map((st, i) => (
        <span key={st} className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          {i > 0 && <span className="sep" aria-hidden><Icon.ChevronRight size={14} /></span>}
          <a href={href(`/pipeline?stage=${st}`)} title={STAGE_HELP[st]}><i style={{ background: TONE_MARK[STAGE_TONE[st]] }} aria-hidden />{label(st)}<b>{n[st]}</b></a>
        </span>
      ))}
    </nav>
  );
}

/** One item's path through the pipeline, from the audit log. */
export function ItemPath({ it }: { it: Submission }) {
  const { s } = useStore();
  const all = useTransitions(s);
  const steps = all.filter((t) => t.itemId === it.id);
  if (!steps.length) return null;
  return (
    <div className="path" aria-label="Path through the pipeline">
      {steps.map((t, i) => (
        <span key={`${t.at}-${i}`} className="row" style={{ gap: 0, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          {i > 0 && <span className="arrow" aria-hidden><Icon.Arrow size={14} /></span>}
          <span className={`step${i === steps.length - 1 ? ' now' : ''}`}>
            <Lozenge tone={STAGE_TONE[t.to]} title={t.expired ? 'The approval expired' : undefined}>{label(t.to)}</Lozenge>
            <span className="when">{fmtDate(t.at)}{i === steps.length - 1 ? ', now' : ''}</span>
          </span>
        </span>
      ))}
    </div>
  );
}
