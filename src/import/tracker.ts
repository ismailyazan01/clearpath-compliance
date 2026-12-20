// Excel / CSV tracker importer. Detects the header row, maps column aliases to fields, normalizes
// values and records every problem as a data-quality issue instead of silently guessing.

import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import ExcelJS from 'exceljs';
import type { DataIssue, HistoricalItem, LiveStatus } from '../types.js';
import { dateToIso, excelSerialToIso, parseLooseDate } from '../util/dates.js';
import { sha256 } from '../util/hash.js';
import {
  isApproved, normalizeChannel, normalizeLive, normalizeOfferType, normalizeProduct, normalizeRounds, normalizeStatus,
} from './normalize.js';

export type Field =
  | 'id' | 'dateIn' | 'requester' | 'channel' | 'partner' | 'product' | 'offerType' | 'description' | 'reviewer'
  | 'status' | 'rounds' | 'targetLaunch' | 'approvedDate' | 'notes' | 'copy' | 'live' | 'expires';

const ALIASES: Record<Field, string[]> = {
  id: ['id', 'item id', 'request id', 'request #', 'request no', 'req #', 'req id', 'ticket', 'ticket id', 'ticket #', 'tracking id', 'ref', 'reference', '#', 'no'],
  dateIn: ['date in', 'date submitted', 'submitted', 'submitted on', 'received', 'date received', 'request date'],
  requester: ['requester', 'requested by', 'submitted by', 'owner', 'marketer'],
  channel: ['channel', 'marketing channel', 'medium'],
  partner: ['partner', 'affiliate', 'affiliate partner', 'publisher'],
  product: ['product', 'product line', 'lob', 'line of business'],
  offerType: ['offer type', 'offer', 'offer kind'],
  description: ['description', 'item', 'asset', 'title', 'item description', 'name'],
  reviewer: ['reviewer', 'assigned to', 'compliance reviewer', 'assignee', 'reviewed by'],
  status: ['status', 'decision', 'review status', 'outcome'],
  rounds: ['round', 'rounds', '# rounds', 'revision', 'revisions', 'review rounds'],
  targetLaunch: ['target launch', 'launch date', 'needed by', 'due', 'go live', 'target date'],
  approvedDate: ['approved date', 'approval date', 'date approved', 'decision date', 'date decided', 'closed'],
  notes: ['notes', 'comments', 'compliance notes', 'remarks'],
  copy: ['copy', 'final copy', 'approved copy', 'ad copy', 'copy text', 'final text'],
  live: ['live', 'live?', 'in market', 'running', 'is live'],
  expires: ['expires', 'expiry', 'expiration', 'approval expires', 'expiration date', 'expires on'],
};
const DATE_FIELDS = new Set<Field>(['dateIn', 'approvedDate', 'targetLaunch', 'expires']);

const headerKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[_]/g, ' ').replace(/[^a-z0-9#? ]/g, '').replace(/\s+/g, ' ').trim();
const ALIAS_INDEX = new Map<string, Field>();
for (const [field, list] of Object.entries(ALIASES) as [Field, string[]][]) for (const a of list) ALIAS_INDEX.set(headerKey(a), field);

export interface TrackerImportOptions { asOf: string; defaultYear?: number }

interface RawSheet { file: string; sheet?: string; rows: string[][] }

export interface TrackerImportResult { items: HistoricalItem[]; issues: DataIssue[]; sheets: { file: string; sheet?: string; rows: number; headerRow?: number }[] }

export async function importTrackers(files: string[], opts: TrackerImportOptions): Promise<TrackerImportResult> {
  const issues: DataIssue[] = [];
  const items: HistoricalItem[] = [];
  const sheets: TrackerImportResult['sheets'] = [];
  const seen = new Map<string, number>();
  for (const file of files) {
    const raws = await readSheets(file);
    for (const raw of raws) {
      const res = importSheet(raw, opts, issues, seen);
      items.push(...res.items);
      sheets.push({ file: raw.file, sheet: raw.sheet, rows: res.items.length, headerRow: res.headerRow });
    }
  }
  return { items, issues, sheets };
}

async function readSheets(file: string): Promise<RawSheet[]> {
  const ext = extname(file).toLowerCase();
  const name = basename(file);
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
    const text = readFileSync(file, 'utf8');
    const rows = parseRows(text, ext === '.tsv' ? '\t' : ',');
    return [{ file: name, rows }];
  }
  if (ext === '.xlsx' || ext === '.xlsm') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const out: RawSheet[] = [];
    wb.eachSheet((ws) => {
      const rows: string[][] = [];
      ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        const vals: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => { vals[col - 1] = cellToString(cell.value); });
        rows[rowNumber - 1] = Array.from(vals, (v) => v ?? '');
      });
      out.push({ file: name, sheet: ws.name, rows: Array.from(rows, (r) => r ?? []) });
    });
    return out;
  }
  throw new Error(`Unsupported tracker format: ${file} (use .xlsx or .csv; export .xls to .xlsx first)`);
}

function parseRows(text: string, delimiter: string): string[][] {
  // Header detection needs positional rows (the header may not be the first line), so parse positionally.
  return positional(text, delimiter);
}

function positional(text: string, delimiter: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); out.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); out.push(row); }
  return out;
}

/** exceljs cell values come in several shapes (rich text, formulas, hyperlinks, dates). */
export function cellToString(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return dateToIso(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((r) => r.text).join('');
    if ('result' in o) return cellToString(o.result);
    if ('text' in o) return cellToString(o.text);
    if ('error' in o) return '';
  }
  return String(v);
}

function detectHeader(rows: string[][]): { rowIdx: number; cols: Map<number, Field> } | undefined {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const cols = new Map<number, Field>();
    const used = new Set<Field>();
    (rows[r] ?? []).forEach((cell, c) => {
      const f = ALIAS_INDEX.get(headerKey(cell ?? ''));
      if (f && !used.has(f)) { cols.set(c, f); used.add(f); }
    });
    if (cols.size >= 3 && used.has('status')) return { rowIdx: r, cols };
  }
  return undefined;
}

const ID_OK = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,40}$/;

function importSheet(raw: RawSheet, opts: TrackerImportOptions, issues: DataIssue[], seen: Map<string, number>) {
  const header = detectHeader(raw.rows);
  const items: HistoricalItem[] = [];
  if (!header) {
    issues.push({ code: 'header_not_found', source: { file: raw.file, sheet: raw.sheet }, message: 'No header row with a Status column and at least 3 known columns in the first 15 rows; sheet skipped.' });
    return { items, headerRow: undefined };
  }
  const headerCells = raw.rows[header.rowIdx];
  const unmapped = headerCells.map((h, i) => (h && !header.cols.has(i) ? h : '')).filter(Boolean);
  if (unmapped.length) {
    issues.push({ code: 'columns_unmapped', source: { file: raw.file, sheet: raw.sheet }, message: `Columns kept in raw data only: ${unmapped.join(', ')}` });
  }
  const sheetYear = Number((raw.sheet ?? raw.file).match(/20\d{2}/)?.[0]) || undefined;

  for (let r = header.rowIdx + 1; r < raw.rows.length; r++) {
    const cells = raw.rows[r] ?? [];
    if (cells.every((c) => !c || !String(c).trim())) continue;
    const rowNo = r + 1;
    const src = { file: raw.file, sheet: raw.sheet, row: rowNo };
    const get = (f: Field) => {
      for (const [c, field] of header.cols) if (field === f) return String(cells[c] ?? '').trim();
      return '';
    };
    const rawRec: Record<string, string> = {};
    headerCells.forEach((h, i) => { if (h) rawRec[h] = String(cells[i] ?? ''); });
    const itemIssues: DataIssue[] = [];
    const issue = (code: string, message: string) => itemIssues.push({ code, message, source: src });

    // ID
    let id = get('id');
    let idGenerated = false;
    if (!ID_OK.test(id)) {
      if (id) issue('id_invalid', `ID "${id}" is not usable; generated one.`);
      else issue('id_missing', 'Row has no ID; generated one.');
      id = `GEN-${sha256(`${raw.file}|${raw.sheet ?? ''}|${rowNo}`).slice(0, 8)}`;
      idGenerated = true;
    }
    const prior = seen.get(id) ?? 0;
    if (prior > 0) {
      issue('id_duplicate', `ID ${id} appears more than once; this row imported as ${id}~${prior + 1}.`);
      seen.set(id, prior + 1);
      id = `${id}~${prior + 1}`;
    } else seen.set(id, 1);

    const fallbackYear = Number(id.match(/^(?:[A-Za-z]+-)?(20\d{2})[-_]/)?.[1]) || sheetYear || opts.defaultYear;
    const date = (f: Field) => {
      const v = get(f);
      if (!v) return undefined;
      const p = /^\d+(\.\d+)?$/.test(v) && DATE_FIELDS.has(f) ? { iso: excelSerialToIso(Number(v)), yearInferred: false } : parseLooseDate(v, fallbackYear);
      if (!p.iso) { issue('date_unparsed', `${f} "${v}" could not be parsed.`); return undefined; }
      if (p.yearInferred) issue('date_year_inferred', `${f} "${v}" has no year; assumed ${fallbackYear}.`);
      return p.iso;
    };

    const statusRaw = get('status');
    const st = normalizeStatus(statusRaw);
    if (st.decision === 'unknown') issue('status_unknown', `Status "${statusRaw}" not recognized.`);
    const productRaw = get('product');
    const product = normalizeProduct(productRaw);
    if (!product) issue('product_unknown', `Product "${productRaw}" not recognized.`);
    const description = get('description');
    const ot = normalizeOfferType(get('offerType'), productRaw, description, product);
    if (ot.inferred && ot.offerType) issue('offer_type_inferred', `Offer type inferred as ${ot.offerType}.`);
    const ch = normalizeChannel(get('channel'), get('partner'));
    if (!ch.channel) issue('channel_unknown', `Channel "${get('channel')}" not recognized.`);

    const dateIn = date('dateIn');
    let decisionDate = date('approvedDate');
    let decisionDateSource: HistoricalItem['decisionDateSource'] = decisionDate ? 'approved_date' : undefined;
    const decided = st.decision === 'approved' || st.decision === 'approved_with_conditions' || st.decision === 'rejected';
    if (decided && !decisionDate && dateIn) {
      decisionDate = dateIn;
      decisionDateSource = 'date_in';
      issue('decision_date_fallback', 'No decision date; using the submission date to select the rules in effect.');
    }
    const expiresOn = date('expires');
    const liveCol = normalizeLive(get('live'));
    let live: LiveStatus;
    let liveSource: string;
    if (!isApproved(st.decision)) { live = 'not_live'; liveSource = 'not approved'; }
    else if (st.live) { live = st.live; liveSource = `status "${statusRaw}"`; }
    else if (liveCol) { live = liveCol; liveSource = `live column "${get('live')}"`; }
    else if (expiresOn) { live = expiresOn >= opts.asOf ? 'possibly_live' : 'not_live'; liveSource = `approval expires ${expiresOn}`; }
    else { live = 'unknown'; liveSource = 'no live or expiry information'; }

    const copy = get('copy');
    const item: HistoricalItem = {
      id, idGenerated, source: src, raw: rawRec,
      dateIn, decisionDate, decisionDateSource,
      requester: get('requester') || undefined,
      reviewer: get('reviewer') || undefined,
      product, offerType: ot.offerType, offerTypeInferred: ot.inferred,
      channel: ch.channel, platform: ch.platform, partner: ch.partner,
      description: description || undefined,
      statusRaw, decision: st.decision,
      rounds: normalizeRounds(get('rounds')),
      notes: get('notes') || undefined,
      copyText: copy || undefined,
      copySource: copy ? 'tracker' : undefined,
      live, liveSource, expiresOn,
      emails: [],
    };
    for (const i of itemIssues) i.itemId = id;
    issues.push(...itemIssues);
    items.push(item);
  }
  return { items, headerRow: header.rowIdx + 1 };
}
