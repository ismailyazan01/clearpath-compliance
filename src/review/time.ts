// Business-day arithmetic for SLAs (weekends skipped; public holidays are not modeled).

export const isoDate = (iso: string) => iso.slice(0, 10);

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
