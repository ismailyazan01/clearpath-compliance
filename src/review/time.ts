// Dates for the review workflow. Instants are stored as ISO timestamps (UTC). A business date is
// the calendar date of an instant in the company's time zone (settings.timeZone), so "today", SLA
// due dates and the rules in effect are the same for everyone, wherever they sit and whatever the
// UTC date is. Business-day arithmetic skips weekends; public holidays are not modeled.

interface Parts { year: number; month: number; day: number; hour: number; minute: number; second: number }

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    formatters.set(timeZone, f);
  }
  return f;
}

function partsAt(ms: number, timeZone: string): Parts {
  const p: Record<string, number> = {};
  for (const x of formatter(timeZone).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** True when the name is an IANA time zone this runtime knows, such as "America/Chicago". */
export function isTimeZone(name: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return true; } catch { return false; }
}

/** The business date (YYYY-MM-DD) of an instant. A plain date passes through unchanged. */
export function businessDate(instant: string, timeZone: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(instant)) return instant;
  const p = partsAt(Date.parse(instant), timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** The hour (0-23) of an instant on the business clock. */
export function businessHour(instant: string, timeZone: string): number {
  return partsAt(Date.parse(instant), timeZone).hour;
}

/** The instant (ISO, UTC) of a wall-clock time on a business date, daylight saving included. */
export function businessTime(date: string, hour: number, minute: number, timeZone: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour, minute);
  const offset = (ms: number) => { const p = partsAt(ms, timeZone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms; };
  let ms = wall - offset(wall);
  ms = wall - offset(ms);
  return new Date(ms).toISOString();
}

function toDate(d: string): Date { return new Date(`${d.slice(0, 10)}T00:00:00Z`); }
function fromDate(d: Date): string { return d.toISOString().slice(0, 10); }
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

export function addBusinessDays(date: string, n: number): string {
  const d = toDate(date);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (!isWeekend(d)) left--;
  }
  return fromDate(d);
}

/** Business days from a to b (0 if same day; b after a). Weekend days are not counted. */
export function businessDaysBetween(a: string, b: string): number {
  const from = toDate(a);
  const to = toDate(b);
  if (to <= from) return 0;
  let n = 0;
  const d = new Date(from);
  while (d < to) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (!isWeekend(d)) n++;
  }
  return n;
}

export function addCalendarDays(date: string, n: number): string {
  const d = toDate(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fromDate(d);
}

export function addMonths(date: string, n: number): string {
  const d = toDate(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fromDate(d);
}

/** Monday of the ISO week containing the date. */
export function weekStart(date: string): string {
  const d = toDate(date);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return fromDate(d);
}
