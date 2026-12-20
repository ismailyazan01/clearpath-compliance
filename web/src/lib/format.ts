// Dates and numbers for display. Every date is a business date: the calendar date in the company's
// time zone (settings.timeZone), the same clock the workflow uses for "today" and SLA due dates.
import { businessDate, businessDaysBetween } from '../../../src/review/time.js';
import { getState } from '../store';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const timeZone = () => getState().settings.timeZone;
export const todayIso = () => businessDate(new Date().toISOString(), timeZone());

/** "Dec 19", or "Dec 19, 2025" outside the current year. `year` always shows it; `weekday` adds "Fri". */
export function fmtDate(iso?: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  if (!iso) return '';
  const day = businessDate(iso, timeZone());
  const [y, m, d] = day.split('-').map(Number);
  const showYear = opts.year || y !== Number(todayIso().slice(0, 4));
  const base = `${MONTHS[m - 1]} ${d}${showYear ? `, ${y}` : ''}`;
  return opts.weekday ? `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${base}` : base;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
/** Date and time on the company clock, with the zone: "Dec 19, 11:12 PM CST". */
export function fmtDateTime(iso?: string): string {
  if (!iso) return '';
  const tz = timeZone();
  let f = clocks.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }); clocks.set(tz, f); }
  return `${fmtDate(iso)}, ${f.format(new Date(iso))}`;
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

export function dueText(due?: string): { text: string; tone: 'bad' | 'warn' | '' } | undefined {
  if (!due) return undefined;
  const today = todayIso();
  if (due < today) {
    const n = businessDaysBetween(due, today);
    return { text: `Overdue ${plural(Math.max(n, 1), 'business day')}`, tone: 'bad' };
  }
  if (due === today) return { text: 'Due today', tone: 'warn' };
  return { text: businessDaysBetween(today, due) === 1 ? 'Due tomorrow' : `Due ${fmtDate(due, { weekday: true })}`, tone: '' };
}

export const pct = (x?: number, digits = 0) => (x === undefined ? '-' : `${(x * 100).toFixed(digits)}%`);
export const num = (x?: number, digits = 1) => (x === undefined ? '-' : Number.isInteger(x) ? String(x) : x.toFixed(digits));
export const plural = (n: number, w: string, p = `${w}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? w : p}`;
