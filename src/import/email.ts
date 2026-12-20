// Email thread importer (.eml). Emails are linked to tracker items only by an exact item ID in the
// subject or body, or by an explicit manual-links file. No fuzzy matching: a wrong link would
// attach one item's feedback to another item, so unlinked emails are reported for a human instead.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { simpleParser, type AddressObject } from 'mailparser';
import type { CompanyInfo, DataIssue, EmailMessage, HistoricalItem } from '../types.js';
import { parseCsv } from '../util/csv.js';

export interface ParsedEmail extends Omit<EmailMessage, 'linkedBy' | 'isCompliance'> { relPath: string }

function listEml(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.toLowerCase().endsWith('.eml')) out.push(p);
    }
  };
  walk(dir);
  return out;
}

const addrList = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => (v.address ?? '').toLowerCase())).filter(Boolean);

/** Remove quoted earlier messages so the same feedback is not counted once per reply. */
export function stripQuoted(body: string): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) continue;
    if (/^On .{4,120} wrote:\s*$/.test(line.trim())) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break;
    if (/^From: .+/.test(line) && out.length > 0 && out[out.length - 1].trim() === '') break;
    out.push(line);
  }
  return out.join('\n').trim();
}

export async function parseEmailDir(dir: string): Promise<{ emails: ParsedEmail[]; issues: DataIssue[] }> {
  const emails: ParsedEmail[] = [];
  const issues: DataIssue[] = [];
  for (const path of listEml(dir)) {
    const rel = relative(dir, path) || basename(path);
    try {
      const m = await simpleParser(readFileSync(path));
      const fromVal = m.from?.value?.[0];
      emails.push({
        relPath: rel,
        file: rel,
        messageId: m.messageId,
        date: m.date ? m.date.toISOString() : undefined,
        from: (fromVal?.address ?? '').toLowerCase(),
        fromName: fromVal?.name || undefined,
        to: [...addrList(m.to), ...addrList(m.cc)],
        subject: m.subject ?? '',
        body: stripQuoted(m.text ?? ''),
        inReplyTo: m.inReplyTo || undefined,
        references: Array.isArray(m.references) ? m.references : m.references ? [m.references] : undefined,
      });
    } catch (e) {
      issues.push({ code: 'email_unreadable', source: { file: rel }, message: `Could not parse email: ${(e as Error).message}` });
    }
  }
  return { emails, issues };
}

/** Find item IDs that appear as whole tokens (not inside a longer ID). */
export function findIds(text: string, ids: string[]): string[] {
  const found: string[] = [];
  for (const id of ids) {
    let i = text.indexOf(id);
    while (i >= 0) {
      const before = i === 0 ? '' : text[i - 1];
      const after = text[i + id.length] ?? '';
      if (!/[A-Za-z0-9]/.test(before) && !/[A-Za-z0-9]/.test(after)) { found.push(id); break; }
      i = text.indexOf(id, i + 1);
    }
  }
  return found;
}

export function linkEmails(
  emails: ParsedEmail[], items: HistoricalItem[], company: CompanyInfo, manualLinksCsv?: string,
): { issues: DataIssue[]; unlinked: string[] } {
  const issues: DataIssue[] = [];
  const byId = new Map(items.map((it) => [it.id, it]));
  const ids = items.filter((it) => !it.idGenerated && !it.id.includes('~')).map((it) => it.id);
  const reviewerNames = new Set(items.map((it) => it.reviewer?.toLowerCase().trim()).filter(Boolean) as string[]);
  const mailboxes = new Set(company.complianceMailboxes.map((m) => m.toLowerCase()));
  const domains = company.complianceDomains.map((d) => d.toLowerCase());
  const isCompliance = (e: ParsedEmail) =>
    mailboxes.has(e.from) || domains.some((d) => e.from.endsWith('@' + d)) ||
    (!!e.fromName && reviewerNames.has(e.fromName.toLowerCase().trim()));

  const manual = new Map<string, string[]>();
  if (manualLinksCsv) {
    for (const row of parseCsv(manualLinksCsv)) {
      const f = (row.email_file ?? '').trim();
      const id = (row.item_id ?? '').trim();
      if (!f || !id) continue;
      if (!byId.has(id)) { issues.push({ code: 'manual_link_unknown_item', source: { file: f }, message: `Manual link points to unknown item ${id}.` }); continue; }
      manual.set(f, [...(manual.get(f) ?? []), id]);
    }
  }

  const links = new Map<ParsedEmail, { ids: string[]; by: EmailMessage['linkedBy'] }>();
  for (const e of emails) {
    if (manual.has(e.file)) { links.set(e, { ids: manual.get(e.file)!, by: 'manual' }); continue; }
    const inSubject = findIds(e.subject, ids);
    if (inSubject.length) { links.set(e, { ids: inSubject, by: 'id_in_subject' }); continue; }
    const inBody = findIds(e.body, ids);
    if (inBody.length) links.set(e, { ids: inBody, by: 'id_in_body' });
  }
  // Replies without an ID inherit the item of the message they reply to (exact Message-ID match only).
  const byMessageId = new Map<string, ParsedEmail>();
  for (const e of emails) if (e.messageId) byMessageId.set(e.messageId, e);
  for (let changed = true; changed;) {
    changed = false;
    for (const e of emails) {
      if (links.has(e)) continue;
      const parents = [e.inReplyTo, ...(e.references ?? []).slice().reverse()].filter(Boolean) as string[];
      for (const pid of parents) {
        const parent = byMessageId.get(pid);
        const pl = parent && links.get(parent);
        if (pl) { links.set(e, { ids: pl.ids, by: 'reply_thread' }); changed = true; break; }
      }
    }
  }

  const unlinked: string[] = [];
  for (const e of emails) {
    const linked = links.get(e);
    if (!linked) {
      unlinked.push(e.file);
      issues.push({ code: 'email_unlinked', source: { file: e.file }, message: `No tracker ID found in "${e.subject}" or its reply chain; add it to the manual links file to include its feedback.` });
      continue;
    }
    if (linked.ids.length > 1) {
      issues.push({ code: 'email_multi_linked', source: { file: e.file }, message: `Email mentions several items (${linked.ids.join(', ')}); its feedback is attached to each.` });
    }
    for (const id of linked.ids) {
      const { relPath: _r, ...rest } = e;
      byId.get(id)!.emails.push({ ...rest, isCompliance: isCompliance(e), linkedBy: linked.by });
    }
  }
  for (const it of items) it.emails.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.file.localeCompare(b.file));
  return { issues, unlinked };
}
