import { businessDaysBetween } from '../../../src/review/time.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const todayIso = () => new Date().toISOString().slice(0, 10);

export function fmtDate(iso?: string, withDay = false): string {
  if (!iso) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const base = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${d.getUTCFullYear() !== new Date().getUTCFullYear() ? `, ${d.getUTCFullYear()}` : ''}`;
  return withDay ? `${DAYS[d.getUTCDay()]} ${base}` : base;
}

export function fmtDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${fmtDate(iso)}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

export function ago(iso?: string): string {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return fmtDate(iso);
}

export function dueText(due?: string): { text: string; tone: 'critical' | 'warning' | 'muted' } | undefined {
  if (!due) return undefined;
  const today = todayIso();
  if (due < today) {
    const n = businessDaysBetween(due, today);
    return { text: `Overdue ${n || 1} business day${n > 1 ? 's' : ''}`, tone: 'critical' };
  }
  if (due === today) return { text: 'Due today', tone: 'warning' };
  const n = businessDaysBetween(today, due);
  return { text: n === 1 ? 'Due tomorrow' : `Due ${fmtDate(due, true)}`, tone: 'muted' };
}

export const pct = (x?: number, digits = 0) => (x === undefined ? '-' : `${(x * 100).toFixed(digits)}%`);
export const num = (x?: number, digits = 1) => (x === undefined ? '-' : Number.isInteger(x) ? String(x) : x.toFixed(digits));
export const plural = (n: number, w: string, p = `${w}s`) => `${n} ${n === 1 ? w : p}`;
