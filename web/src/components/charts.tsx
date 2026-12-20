// Two charts on the same frame: thin columns on hairline gridlines, one shared baseline.
// ColumnChart is a single series: every column is neutral except the latest, which carries the
// accent. StackedColumns shows a whole split into parts, with a legend and a 2px surface gap
// between segments. Hovering or focusing a column shows all its numbers; every chart has a table view.
import { useState, type ReactNode } from 'react';

const NEUTRAL = '#c1c7d0';
const ACCENT = '#0c66e4';
const GRID = '#ebecf0';
const AXIS = '#c1c7d0';
const LABEL = '#626f86';

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** A column with a rounded top and a square base, drawn as a path. */
function column(x0: number, x1: number, top: number, base: number, round: boolean) {
  const r = round ? Math.min(4, (x1 - x0) / 2, base - top) : 0;
  return `M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x1 - r} Q${x1},${top} ${x1},${top + r} V${base} Z`;
}

interface Frame { W: number; H: number; L: number; R: number; T: number; B: number }
const FRAME: Frame = { W: 640, H: 220, L: 32, R: 8, T: 20, B: 24 };

function Grid({ max, f, y }: { max: number; f: Frame; y: (v: number) => number }) {
  return (
    <>
      {[0, max / 2, max].map((t) => (
        <g key={t}>
          <line x1={f.L} x2={f.W - f.R} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} />
          <text x={f.L - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill={LABEL} style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(t)}</text>
        </g>
      ))}
    </>
  );
}

function Shell({ title, sub, table, setTable, legend, children }: { title: string; sub?: ReactNode; table: boolean; setTable: (t: boolean) => void; legend?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel chart stack">
      <div className="section-head" style={{ marginBottom: 0 }}>
        <h2>{title}</h2>
        {sub && <span className="muted">{sub}</span>}
        <span className="end"><button className="link" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></span>
      </div>
      {!table && legend}
      {children}
    </section>
  );
}

function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  // Positioned in percent of the drawing, so it tracks the chart as it scales.
  const left = (x / w) * 100;
  return <div className="chart-tip" style={{ left: `${left}%`, top: y, transform: left > 60 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>{children}</div>;
}

function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="table"><table><thead><tr>{head.map((h, i) => <th key={h} className={i ? 'num' : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, i) => <td key={i} className={i ? 'num' : undefined}>{c}</td>)}</tr>)}</tbody></table></div>
  );
}

export interface ColumnDatum { label: string; value: number; tip: string; row: (string | number)[] }

export function ColumnChart({ data, title, sub, tableHead }: { data: ColumnDatum[]; title: string; sub?: ReactNode; tableHead: string[] }) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number>();
  const f = FRAME;
  const max = niceMax(Math.max(...data.map((d) => d.value), 1));
  const band = (f.W - f.L - f.R) / data.length;
  const bw = Math.min(24, band * 0.5);
  const y = (v: number) => f.T + (f.H - f.T - f.B) * (1 - v / max);
  const last = data.length - 1;
  return (
    <Shell title={title} sub={sub} table={table} setTable={setTable}>
      {table ? <DataTable head={tableHead} rows={data.map((d) => d.row)} /> : (
        <div style={{ position: 'relative' }} onMouseLeave={() => setHover(undefined)}>
          <svg viewBox={`0 0 ${f.W} ${f.H}`} role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.value}`).join(', ')}`}>
            <Grid max={max} f={f} y={y} />
            {data.map((d, i) => {
              const cx = f.L + band * i + band / 2, top = y(d.value), base = y(0);
              return (
                <g key={d.label} tabIndex={0} role="img" aria-label={d.tip} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(undefined)} style={{ outline: 'none' }}>
                  <rect x={f.L + band * i} y={f.T} width={band} height={f.H - f.T - f.B} fill={hover === i ? 'rgba(9,30,66,0.04)' : 'transparent'} />
                  {base - top > 0 && <path d={column(cx - bw / 2, cx + bw / 2, top, base, true)} fill={i === last ? ACCENT : NEUTRAL} />}
                  <text x={cx} y={f.H - 6} textAnchor="middle" fontSize={11} fill={LABEL}>{d.label}</text>
                  {i === last && <text x={cx} y={top - 6} textAnchor="middle" fontSize={12} fill="#172b4d" fontWeight={600}>{d.value}</text>}
                </g>
              );
            })}
          </svg>
          {hover !== undefined && (
            <Tip x={f.L + band * hover + band / 2} y={8} w={f.W}>
              <span className="head">{data[hover].label}</span>
              <span>{data[hover].tip}</span>
            </Tip>
          )}
        </div>
      )}
    </Shell>
  );
}

export interface Series { key: string; label: string; color: string }
export interface StackDatum { label: string; values: Record<string, number> }

/** Stacked columns, bottom segment first. Colors follow the series, never the rank. */
export function StackedColumns({ data, series, title, sub }: { data: StackDatum[]; series: Series[]; title: string; sub?: ReactNode }) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number>();
  const f = FRAME;
  const total = (d: StackDatum) => series.reduce((n, s) => n + (d.values[s.key] ?? 0), 0);
  const max = niceMax(Math.max(...data.map(total), 1));
  const band = (f.W - f.L - f.R) / data.length;
  const bw = Math.min(24, band * 0.5);
  const y = (v: number) => f.T + (f.H - f.T - f.B) * (1 - v / max);
  const legend = <div className="legend" aria-hidden>{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>;
  return (
    <Shell title={title} sub={sub} table={table} setTable={setTable} legend={legend}>
      {table ? <DataTable head={['Week ending', ...series.map((s) => s.label), 'Total']} rows={data.map((d) => [d.label, ...series.map((s) => d.values[s.key] ?? 0), total(d)])} /> : (
        <div style={{ position: 'relative' }} onMouseLeave={() => setHover(undefined)}>
          <svg viewBox={`0 0 ${f.W} ${f.H}`} role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${total(d)}`).join(', ')}`}>
            <Grid max={max} f={f} y={y} />
            {data.map((d, i) => {
              const cx = f.L + band * i + band / 2;
              let acc = 0;
              const top = series.map((s) => d.values[s.key] ?? 0).reduce((last, v, j) => (v > 0 ? j : last), -1);
              const desc = `${d.label}: ${series.map((s) => `${s.label} ${d.values[s.key] ?? 0}`).join(', ')}, total ${total(d)}`;
              return (
                <g key={d.label} tabIndex={0} role="img" aria-label={desc} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(undefined)} style={{ outline: 'none' }}>
                  <rect x={f.L + band * i} y={f.T} width={band} height={f.H - f.T - f.B} fill={hover === i ? 'rgba(9,30,66,0.04)' : 'transparent'} />
                  {series.map((s, j) => {
                    const v = d.values[s.key] ?? 0;
                    if (!v) return null;
                    // A 2px gap of surface separates each segment from the one below it.
                    const base = y(acc) - (acc > 0 ? 2 : 0), t = y(acc + v);
                    acc += v;
                    if (base - t <= 0) return null;
                    return <path key={s.key} d={column(cx - bw / 2, cx + bw / 2, t, base, j === top)} fill={s.color} />;
                  })}
                  <text x={cx} y={f.H - 6} textAnchor="middle" fontSize={11} fill={LABEL}>{d.label}</text>
                  {i === data.length - 1 && <text x={cx} y={y(total(d)) - 6} textAnchor="middle" fontSize={12} fill="#172b4d" fontWeight={600}>{total(d)}</text>}
                </g>
              );
            })}
          </svg>
          {hover !== undefined && (
            <Tip x={f.L + band * hover + band / 2} y={8} w={f.W}>
              <span className="head">Week ending {data[hover].label}</span>
              {[...series].reverse().map((s) => <span key={s.key} className="line"><i style={{ background: s.color }} /><b>{data[hover].values[s.key] ?? 0}</b>{s.label}</span>)}
              <span className="line"><i /><b>{total(data[hover])}</b>Total</span>
            </Tip>
          )}
        </div>
      )}
    </Shell>
  );
}
