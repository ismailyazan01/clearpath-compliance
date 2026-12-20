import { stringify } from 'csv-stringify/sync';
import { parse } from 'csv-parse/sync';

/** Serialize rows to CSV. An optional banner is written as a leading `#` comment line. */
export function toCsv(rows: Record<string, unknown>[], columns: string[], banner?: string): string {
  const body = stringify(rows.map((r) => columns.map((c) => fmt(r[c]))), { header: true, columns });
  return banner ? `# ${banner.replace(/\r?\n/g, ' ')}\n${body}` : body;
}

function fmt(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.join('; ');
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 10000) / 10000);
  return String(v);
}

/** Parse CSV with a header row; by default `#` comment lines (banners) are skipped. */
export function parseCsv(text: string, opts: { skipCommentLines?: boolean } = {}): Record<string, string>[] {
  const skip = opts.skipCommentLines ?? true;
  return parse(text, {
    columns: true, skip_empty_lines: true,
    ...(skip ? { comment: '#', comment_no_infix: true } : {}),
    relax_column_count: true, bom: true, trim: false,
  }) as Record<string, string>[];
}
