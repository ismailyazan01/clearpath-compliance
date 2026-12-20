// Small SVG charts following the dataviz rules: one hue per series, thin columns with 4px rounded
// data ends, hairline grid, hover tooltips on each mark, and a table view for every chart.
import { useState, type ReactNode } from 'react';

const SERIES = '#257de0';
const GRID = '#e7e7e7';
const AXIS = '#c2c2c2';
const INK2 = '#666666';

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export interface ColumnDatum { label: string; value: number; tip: ReactNode; row: (string | number)[] }

export function ColumnChart({ data, title, tableHead }: { data: ColumnDatum[]; title: string; tableHead: string[] }) {
  const [hover, setHover] = useState<number>();
  const [table, setTable] = useState(false);
  const W = 640, H = 210, L = 34, R = 8, T = 16, B = 26;
  const max = niceMax(Math.max(...data.map((d) => d.value), 1));
  const band = (W - L - R) / data.length;
  const bw = Math.min(24, band * 0.6);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 2, max];
  const last = data.length - 1;
  return (
    <div className="chart">
      <div className="row between" style={{ marginBottom: 4 }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        <button className="ghost sm" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button>
      </div>
      {table ? (
        <table className="t small"><thead><tr>{tableHead.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{data.map((d) => <tr key={d.label}>{d.row.map((c, i) => <td key={i} className="num">{c}</td>)}</tr>)}</tbody></table>
      ) : (
        <div style={{ position: 'relative' }}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.value}`).join(', ')}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} />
                <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill={INK2} style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(t)}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = L + band * i + band / 2;
              const h = Math.max(0, y(0) - y(d.value));
              const r = Math.min(4, h);
              const x0 = cx - bw / 2, x1 = cx + bw / 2, top = y(d.value), base = y(0);
              const path = h > 0 ? `M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x1 - r} Q${x1},${top} ${x1},${top + r} V${base} Z` : '';
              return (
                <g key={d.label} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(undefined)} onFocus={() => setHover(i)} onBlur={() => setHover(undefined)} tabIndex={0}>
                  <rect x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" />
                  {path && <path d={path} fill={SERIES} opacity={hover === undefined || hover === i ? 1 : 0.55} />}
                  <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill={INK2}>{d.label}</text>
                  {(i === last) && <text x={cx} y={top - 5} textAnchor="middle" fontSize={11} fill="#191919" fontWeight={600}>{d.value}</text>}
                </g>
              );
            })}
          </svg>
          {hover !== undefined && (
            <div className="tip" style={{ left: `${((L + band * hover + band / 2) / W) * 100}%`, top: `${(y(data[hover].value) / H) * 100}%` }}>{data[hover].tip}</div>
          )}
        </div>
      )}
    </div>
  );
}

export function HBars({ rows, unit = '' }: { rows: { label: ReactNode; value: number; key: string }[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.key} className="hbar" title={`${r.value}${unit}`}>
          <span className="small">{r.label}</span>
          <div><div className="bar" style={{ width: `${(r.value / max) * 100}%` }} /></div>
          <span className="small num right">{r.value}{unit}</span>
        </div>
      ))}
    </div>
  );
}

export function Meter({ value, tone }: { value: number; tone?: 'critical' }) {
  return <div className={`meter${tone ? ` ${tone}` : ''}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}><div style={{ width: `${value > 0 ? Math.max(2, value * 100) : 0}%` }} /></div>;
}
