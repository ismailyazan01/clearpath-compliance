// Exports. The tracker CSV uses the same columns as the old Excel tracker, so the historical
// consistency audit (and anyone used to the spreadsheet) can read the new system's records.
// The evidence pack answers an auditor's "show me the approval" for one item in one file.

import type { ReviewState, Submission } from './model.js';
import { CHANNEL_LABEL, OFFER_LABEL, PRODUCT_LABEL } from './model.js';
import { userById } from './workflow.js';
import { businessDate } from './time.js';

export const TRACKER_COLUMNS = [
  'ID', 'Date In', 'Requester', 'Channel', 'Product', 'Offer Type', 'Description', 'Reviewer', 'Status', 'Round',
  'Target Launch', 'Decision Date', 'Notes', 'Final Copy', 'Live?', 'Expires',
];

const STATUS_TEXT: Record<Submission['status'], string> = {
  draft: 'Draft', submitted: 'Submitted', in_review: 'In review', changes_requested: 'Revisions requested', escalated: 'In review - legal',
  pending_second_approval: 'In review', approved: 'Approved', approved_with_conditions: 'Approved w/ conditions', rejected: 'Rejected',
  withdrawn: 'Withdrawn', retired: 'Expired',
};

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function trackerRows(s: ReviewState): Record<string, string>[] {
  return s.items.filter((it) => it.status !== 'draft').map((it) => {
    const d = it.decisions[it.decisions.length - 1];
    const decided = d ? it.versions.find((v) => v.n === d.version) : undefined;
    const partner = it.partnerId ? s.partners.find((p) => p.id === it.partnerId)?.name : undefined;
    const channel = it.channel === 'affiliate' && partner ? `Affiliate - ${partner}`
      : it.platform ? `${CHANNEL_LABEL[it.channel]} - ${it.platform}` : CHANNEL_LABEL[it.channel];
    const notes = [
      d?.conditions ? `Conditions: ${d.conditions}` : '',
      d?.basis === 'template_match' ? `Built from the approved template ${d.templateId}.` : '',
      d?.outcome === 'rejected' ? d.note ?? '' : '',
    ].filter(Boolean).join(' ');
    return {
      ID: it.id,
      'Date In': businessDate(it.submittedAt ?? it.createdAt, s.settings.timeZone),
      Requester: userById(s, it.requesterId).name,
      Channel: channel,
      Product: PRODUCT_LABEL[it.product],
      'Offer Type': OFFER_LABEL[it.offerType],
      Description: it.title,
      Reviewer: d ? userById(s, d.by).name : it.assigneeId ? userById(s, it.assigneeId).name : '',
      Status: STATUS_TEXT[it.status],
      Round: String(it.versions.length),
      'Target Launch': it.targetLaunch ?? '',
      'Decision Date': d ? businessDate(d.at, s.settings.timeZone) : '',
      Notes: notes,
      'Final Copy': decided?.copy ?? '',
      'Live?': it.launchedAt && it.status !== 'retired' ? 'Yes' : 'No',
      Expires: d?.expiresOn ?? '',
    };
  });
}

export function trackerCsv(s: ReviewState): string {
  const rows = trackerRows(s);
  return [TRACKER_COLUMNS.join(','), ...rows.map((r) => TRACKER_COLUMNS.map((c) => csvCell(r[c] ?? '')).join(','))].join('\n') + '\n';
}

export function evidencePack(s: ReviewState, itemId: string) {
  const it = s.items.find((x) => x.id === itemId);
  if (!it) throw new Error(`Unknown item ${itemId}`);
  const name = (id?: string) => (id ? userById(s, id).name : undefined);
  return {
    exportedFor: 'Approval evidence: who approved which version, under which rules',
    item: {
      id: it.id, title: it.title, product: it.product, offerType: it.offerType, channel: it.channel, platform: it.platform,
      partner: it.partnerId ? s.partners.find((p) => p.id === it.partnerId)?.name : undefined, landingPageUrl: it.landingPageUrl,
      requester: name(it.requesterId), submittedBy: name(it.submittedById), status: it.status, launchedAt: it.launchedAt, retiredAt: it.retiredAt,
    },
    decisions: it.decisions.map((d) => ({ ...d, by: name(d.by), secondApproval: d.secondApproval && { ...d.secondApproval, by: name(d.secondApproval.by) } })),
    versions: it.versions.map((v) => ({
      n: v.n, createdAt: v.createdAt, author: name(v.authorId), contentHash: v.contentHash, assets: v.assets, copy: v.copy, changeNote: v.changeNote,
      adTextReadFrom: v.copySource ? v.assets.find((a) => a.sha256 === v.copySource)?.name : undefined,
      precheck: { ruleDate: v.precheck.ruleDate, referenceVersion: v.precheck.referenceVersion, referenceSha: v.precheck.referenceSha, findings: v.precheck.findings, passed: v.precheck.autoChecks },
      requesterExplanations: v.responses,
      reviewerDecisions: Object.fromEntries(Object.entries(v.review.dispositions).map(([k, d]) => [k, { ...d, by: name(d.by) }])),
      reviewerAddedFindings: v.review.added.map((a) => ({ ...a, by: name(a.by) })),
      humanChecklist: v.review.checklist,
    })),
    escalations: it.escalations.map((e) => ({ ...e, requestedBy: name(e.requestedBy), resolvedBy: name(e.resolvedBy) })),
    comments: it.comments.map((c) => ({ ...c, author: name(c.authorId) })),
    events: s.events.filter((e) => e.itemId === it.id).map((e) => ({ ...e, actor: name(e.actorId) })),
  };
}
