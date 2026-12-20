// Date helpers. All dates are ISO YYYY-MM-DD strings (no time zone); comparisons are lexical.

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function toIso(y: number, m: number, d: number): string | undefined {
  const s = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(s) ? s : undefined;
}

export function dateToIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Excel serial date (1900 system) to ISO. */
export function excelSerialToIso(serial: number): string | undefined {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return undefined;
  const ms = Math.round((serial - 25569) * 86400000);
  return dateToIso(new Date(ms));
}

export interface ParsedDate { iso?: string; yearInferred: boolean }

/**
 * Parse the date formats found in trackers. US month/day order is assumed for slash dates.
 * A date without a year ("12/02") takes `fallbackYear` and is reported as inferred.
 */
export function parseLooseDate(input: string, fallbackYear?: number): ParsedDate {
  const s = input.trim();
  if (!s) return { yearInferred: false };
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) {
    return { iso: toIso(+m[1], +m[2], +m[3]), yearInferred: false };
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    let y = +m[3];
    if (m[3].length === 2) y += 2000;
    return { iso: toIso(y, +m[1], +m[2]), yearInferred: false };
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})$/))) {
    if (fallbackYear === undefined) return { yearInferred: true };
    return { iso: toIso(fallbackYear, +m[1], +m[2]), yearInferred: true };
  }
  if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/))) {
    const mon = MONTHS[m[1].slice(0, 4).toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mon) return { iso: toIso(+m[3], mon, +m[2]), yearInferred: false };
  }
  if ((m = s.match(/^(\d{1,2}) ([A-Za-z]{3,9})\.? (\d{4})$/))) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon) return { iso: toIso(+m[3], mon, +m[1]), yearInferred: false };
  }
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 20000 && n < 80000) return { iso: excelSerialToIso(n), yearInferred: false };
  }
  return { yearInferred: false };
}

/** True when `date` falls in [from, to). */
export function inEffect(date: string, from: string, to?: string): boolean {
  return date >= from && (to === undefined || date < to);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function addDays(iso: string, days: number): string {
  return dateToIso(new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400000));
}
