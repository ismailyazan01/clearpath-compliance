// Workflow actions. Each one checks who may do it and in which state, mutates the state, and
// appends an audit event. The guards encode the review policy:
//   - submissions need complete intake, and every blocking finding fixed or explained;
//   - nothing approves an item except a named person (or an exact match to a template a named person approved);
//   - an item can't be approved while a blocking finding is confirmed, an escalation is open,
//     or a human checklist item is unticked;
//   - dismissing a blocking finding requires a reason, and approval then needs a second person (a lead);
//   - dismissals carry over to the next version only where the quoted text is unchanged.

import type { ReferenceData } from '../types.js';
import { normalizeForMatch } from '../util/text.js';
import { sha256Text } from '../util/sha256.js';
import {
  APPROVED_STATUSES, OPEN_STATUSES, type Asset, type CommentAnchor, type DecisionRecord, type DismissReason, type Escalation,
  type RateSheetChange, type ReviewState, type Status, type Submission, type User, type Version,
} from './model.js';
import { rateChangeImpact, type RateChangeInput } from './impact.js';
import { historyBaseline, historyRange, type HistoryFile } from './history.js';
import { blocking, humanChecks, intakeIssues, needsHuman, precheck, type Draft, type HumanCheckDef } from './precheck.js';
import { copySourceAsset, editedFromFile, withFileFindings } from './creative.js';
import { addBusinessDays, addMonths, businessDate, isTimeZone } from './time.js';
import { renderTemplate, templateFieldProblems } from './rules.js';
import { autoAssign } from './routing.js';

export class WorkflowError extends Error {}

export interface Ctx { ref: ReferenceData; human: HumanCheckDef[]; now: string }

export const SYSTEM = 'system';
/** Today's business date: the date in the company's time zone, not UTC and not the viewer's. */
export const businessToday = (s: ReviewState, ctx: Ctx) => businessDate(ctx.now, s.settings.timeZone);
const fail = (msg: string): never => { throw new WorkflowError(msg); };

export function userById(s: ReviewState, id: string): User {
  if (id === SYSTEM) return { id: SYSTEM, name: 'Automatic', role: 'lead', title: 'System' };
  return s.users.find((u) => u.id === id) ?? fail(`Unknown user ${id}`);
}
export function itemById(s: ReviewState, id: string): Submission {
  return s.items.find((i) => i.id === id) ?? fail(`Unknown item ${id}`);
}
export const isCompliance = (u: User) => u.role === 'reviewer' || u.role === 'lead';
export const latest = (it: Submission): Version | undefined => it.versions[it.versions.length - 1];
export const currentDecision = (it: Submission): DecisionRecord | undefined => it.decisions[it.decisions.length - 1];
export const isApprovedStatus = (st: Status) => APPROVED_STATUSES.includes(st);

/** People who may act for the requester side of an item. */
export function isRequesterSide(s: ReviewState, u: User, it: Submission): boolean {
  if (it.requesterId === u.id || it.submittedById === u.id) return true;
  if (u.role === 'affiliate_manager' && it.partnerId) return s.partners.some((p) => p.id === it.partnerId && p.managerId === u.id);
  if (u.role === 'partner') return !!it.partnerId && it.partnerId === u.partnerId;
  return false;
}

export function canSee(s: ReviewState, u: User, it: Submission): boolean {
  return isCompliance(u) || u.role === 'legal' || isRequesterSide(s, u, it);
}

export function visibleItems(s: ReviewState, u: User): Submission[] {
  return s.items.filter((it) => canSee(s, u, it));
}

function event(s: ReviewState, ctx: Ctx, actorId: string, type: string, summary: string, itemId?: string) {
  s.events.push({ id: ++s.counters.event, at: ctx.now, actorId, type, itemId, summary });
}

function notify(s: ReviewState, ctx: Ctx, userIds: (string | undefined)[], text: string, itemId?: string) {
  for (const userId of new Set(userIds.filter((x): x is string => !!x && x !== SYSTEM))) {
    s.notifications.push({ id: ++s.counters.notification, userId, at: ctx.now, text, itemId, read: false });
  }
}

function requesterSideIds(s: ReviewState, it: Submission): string[] {
  const ids = [it.requesterId, it.submittedById];
  const p = it.partnerId ? s.partners.find((x) => x.id === it.partnerId) : undefined;
  if (p) { ids.push(p.managerId); ids.push(...s.users.filter((u) => u.partnerId === p.id).map((u) => u.id)); }
  return ids;
}

function requireCompliance(s: ReviewState, actorId: string): User {
  const u = userById(s, actorId);
  if (!isCompliance(u)) fail('Only compliance reviewers can do this.');
  return u;
}

function requireRequester(s: ReviewState, actorId: string, it: Submission): User {
  const u = userById(s, actorId);
  if (!isRequesterSide(s, u, it)) fail('Only the requester side of this item can do this.');
  return u;
}

function startIfQueued(s: ReviewState, ctx: Ctx, u: User, it: Submission) {
  if (it.status === 'submitted') {
    it.status = 'in_review';
    if (!it.assigneeId) it.assigneeId = u.id;
    event(s, ctx, u.id, 'review_started', `Review started by ${u.name}`, it.id);
  }
}

function requireReviewable(it: Submission) {
  if (it.status !== 'submitted' && it.status !== 'in_review') fail(`Item is ${it.status.replace(/_/g, ' ')}, not in review.`);
}

function spotCheckSelected(id: string, rate: number): boolean {
  return parseInt(sha256Text(`spot-check:${id}`).slice(0, 8), 16) / 0x100000000 < rate;
}

// ---------------------------------------------------------------------------
// Requester side

export interface SubmitInput {
  itemId?: string;
  draft: Draft;
  assets?: Asset[];
  /** SHA-256 of the attached file whose text the requester used as the ad text. */
  copySource?: string;
  /** Explanations for blocking findings the requester decided not to fix (finding key -> note). */
  responses?: Record<string, string>;
  /** Blocking finding keys seen while drafting (to count fixes made before compliance saw the item). */
  seenBlocking?: string[];
  changeNote?: string;
  templateId?: string;
  templateFields?: Record<string, string>;
  /** Affiliate managers submit on behalf of a partner; internal requesters for themselves. */
  requesterId?: string;
}

export function saveDraft(s: ReviewState, ctx: Ctx, actorId: string, input: SubmitInput): Submission {
  const u = userById(s, actorId);
  if (isCompliance(u) || u.role === 'legal') fail('Compliance users do not create submissions.');
  const d = input.draft;
  let it = input.itemId ? itemById(s, input.itemId) : undefined;
  if (it && it.status !== 'draft') fail('Only drafts can be saved this way.');
  if (!it) {
    it = newItem(s, ctx, u, input);
    it.status = 'draft';
    s.items.push(it);
    event(s, ctx, u.id, 'draft_created', `Draft created: ${d.title || 'untitled'}`, it.id);
  }
  Object.assign(it, fieldsFrom(d));
  it.draft = { copy: d.copy, assets: input.assets ?? [], copySource: copySourceAsset(input.assets ?? [], input.copySource)?.sha256, savedAt: ctx.now };
  return it;
}

function fieldsFrom(d: Draft) {
  return {
    title: d.title.trim(), description: (d.description ?? '').trim(), product: d.product!, offerType: d.offerType!, channel: d.channel!,
    platform: d.platform, partnerId: d.channel === 'affiliate' ? d.partnerId : undefined,
    landingPageUrl: d.landingPageUrl?.trim() || undefined, targetLaunch: d.targetLaunch || undefined,
  };
}

function newItem(s: ReviewState, ctx: Ctx, u: User, input: SubmitInput): Submission {
  const year = businessToday(s, ctx).slice(0, 4);
  const id = `CP-${year}-${String(++s.counters.item).padStart(4, '0')}`;
  const requesterId = input.requesterId ?? u.id;
  return {
    id, ...fieldsFrom(input.draft), requesterId, submittedById: u.id, createdAt: ctx.now, status: 'draft',
    versions: [], comments: [], escalations: [], decisions: [],
    templateId: input.templateId, templateFields: input.templateFields,
  };
}

export function submit(s: ReviewState, ctx: Ctx, actorId: string, input: SubmitInput): Submission {
  const u = userById(s, actorId);
  if (isCompliance(u) || u.role === 'legal') fail('Compliance users do not submit items.');
  const d = input.draft;
  const intake = intakeIssues(d);
  if (intake.length) fail(`Complete the submission first: ${intake.map((i) => i.message).join(' ')}`);

  const partner = d.partnerId ? s.partners.find((p) => p.id === d.partnerId) : undefined;
  if (d.channel === 'affiliate' && !partner) fail('Unknown affiliate partner.');
  if (u.role === 'partner' && d.partnerId !== u.partnerId) fail('Partners can submit only their own content.');
  if (u.role === 'affiliate_manager' && partner && partner.managerId !== u.id) fail(`${partner.name} is managed by someone else.`);
  if (partner?.tier === 3 && !input.templateId) fail(`${partner.name} is a template-only partner: start from an approved template.`);

  let template;
  if (input.templateId) {
    template = s.templates.find((t) => t.id === input.templateId) ?? fail('Unknown template.');
    if (template.status !== 'active') fail(`Template ${template.id} is out of date (${template.staleReason ?? 'stale'}); it can't be used until compliance re-approves it.`);
    if (template.product !== d.product || template.offerType !== d.offerType || template.channel !== d.channel) fail('Product, offer type and channel must match the template.');
    const problems = templateFieldProblems(template, input.templateFields ?? {});
    if (problems.length) fail(problems.join(' '));
    if (d.copy !== renderTemplate(template, input.templateFields ?? {})) fail('Template copy was edited. Edited copy needs a normal review: submit it without the template.');
  }

  let it: Submission;
  const existing = input.itemId ? itemById(s, input.itemId) : undefined;
  if (existing) {
    requireRequester(s, actorId, existing);
    const resubmittable: Status[] = ['draft', 'changes_requested', 'approved', 'approved_with_conditions'];
    if (!resubmittable.includes(existing.status)) fail(`Item is ${existing.status.replace(/_/g, ' ')}; it can't take a new version now.`);
    if (existing.templateId && !input.templateId) existing.templateId = undefined;
    it = existing;
    Object.assign(it, fieldsFrom(d));
  } else {
    it = newItem(s, ctx, u, input);
    s.items.push(it);
  }

  const assets = input.assets ?? [];
  const source = copySourceAsset(assets, input.copySource);
  if (input.copySource && !source) fail('The ad text is marked as read from a file that is not attached. Attach the file again, or type the text.');
  const pc = withFileFindings(precheck(d, ctx.ref, businessToday(s, ctx)), d, assets, source?.sha256, ctx.ref);
  const responses: Version['responses'] = {};
  for (const f of blocking(pc)) {
    const note = input.responses?.[f.key]?.trim();
    if (note && note.length >= 10) responses[f.key] = { kind: 'explained', note };
  }
  const unexplained = blocking(pc).filter((f) => !responses[f.key]);
  if (unexplained.length) {
    fail(`Fix or explain each blocking finding before submitting (${unexplained.map((f) => f.criterionId).join(', ')}). An explanation needs at least 10 characters.`);
  }

  const prev = latest(it);
  const contentHash = sha256Text([input.draft.copy, ...assets.map((a) => `${a.name}:${a.sha256}`)].join('\n'));
  const keys = new Set(pc.findings.map((f) => f.key));
  const v: Version = {
    n: (prev?.n ?? 0) + 1, createdAt: ctx.now, authorId: u.id, copy: d.copy, contentHash, assets, copySource: source?.sha256,
    changeNote: input.changeNote?.trim() || undefined, precheck: pc, responses,
    fixedBeforeSubmit: [...new Set(input.seenBlocking ?? [])].filter((k) => !keys.has(k)),
    review: { dispositions: {}, added: [], checklist: {} },
  };
  // Carry dismissals forward only where the quoted text is unchanged (the key includes the quote).
  if (prev) {
    for (const f of pc.findings) {
      const old = prev.review.dispositions[f.key];
      if (old?.status === 'dismissed') v.review.dispositions[f.key] = { ...old, carriedFrom: old.carriedFrom ?? prev.n };
    }
  }
  it.versions.push(v);
  it.draft = undefined;
  it.reReview = undefined;
  it.submittedAt ??= ctx.now;
  it.templateFields = input.templateFields;
  if (input.templateId) it.templateId = input.templateId;

  const isFirst = v.n === 1;
  event(s, ctx, u.id, isFirst ? 'submitted' : 'resubmitted',
    `${isFirst ? 'Submitted' : `Version ${v.n} submitted`} with ${blocking(pc).length} blocking (explained), ${pc.findings.length - blocking(pc).length} other findings; ${v.fixedBeforeSubmit.length} fixed before submitting${source ? `; ad text read from ${source.name}${editedFromFile(d.copy, source) ? ', then changed by the requester' : ''}` : ''}`, it.id);

  // Exact match to an approved template, clean under today's rules: approved on the template's authority.
  const clean = pc.findings.length === 0;
  if (template && clean && s.settings.autoApproveTemplateMatches) {
    const rec: DecisionRecord = {
      outcome: 'approved', version: v.n, contentHash, by: SYSTEM, at: ctx.now, basis: 'template_match', templateId: template.id,
      expiresOn: addMonths(businessToday(s, ctx), s.settings.approvalValidityMonths), referenceVersion: pc.referenceVersion, referenceSha: pc.referenceSha,
      note: `Exact match to template ${template.id}, approved by ${userById(s, template.approvedBy).name} on ${businessDate(template.approvedAt, s.settings.timeZone)}.`,
    };
    it.decisions.push(rec);
    it.status = 'approved';
    it.dueBy = undefined;
    it.roundStartedAt = undefined;
    if (spotCheckSelected(it.id, s.settings.spotCheckRate)) it.spotCheck = { status: 'pending' };
    event(s, ctx, SYSTEM, 'auto_approved_template', `Approved automatically: exact match to template ${template.id}${it.spotCheck ? '; selected for a random spot check' : ''}`, it.id);
    notify(s, ctx, requesterSideIds(s, it), `${it.id} approved (template ${template.id})`, it.id);
    return it;
  }

  it.status = 'submitted';
  it.roundStartedAt = ctx.now;
  it.dueBy = addBusinessDays(businessToday(s, ctx), s.settings.slaBusinessDaysPerRound);
  if (!it.assigneeId) {
    it.assigneeId = autoAssign(s, it.product);
    if (it.assigneeId) event(s, ctx, SYSTEM, 'assigned', `Assigned to ${userById(s, it.assigneeId).name} (product expertise, lowest open load)`, it.id);
  }
  notify(s, ctx, [it.assigneeId], `${it.id} ${isFirst ? 'submitted' : `resubmitted (v${v.n})`}: ${it.title}`, it.id);
  return it;
}

export function withdraw(s: ReviewState, ctx: Ctx, actorId: string, itemId: string) {
  const it = itemById(s, itemId);
  requireRequester(s, actorId, it);
  if (![...OPEN_STATUSES, 'changes_requested', 'draft'].includes(it.status)) fail('Only open items can be withdrawn.');
  it.status = 'withdrawn';
  event(s, ctx, actorId, 'withdrawn', 'Withdrawn by requester', it.id);
}

export function markLaunched(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, date: string) {
  const it = itemById(s, itemId);
  requireRequester(s, actorId, it);
  if (!isApprovedStatus(it.status)) fail('Only approved items can be launched.');
  const dec = currentDecision(it)!;
  if (dec.expiresOn && date >= dec.expiresOn) fail(`The approval expires on ${dec.expiresOn}.`);
  it.launchedAt = date;
  event(s, ctx, actorId, 'launched', `Marked live from ${date} (approved version ${dec.version})`, it.id);
}

export function retire(s: ReviewState, ctx: Ctx, actorId: string, itemId: string) {
  const it = itemById(s, itemId);
  const u = userById(s, actorId);
  if (!isRequesterSide(s, u, it) && !isCompliance(u)) fail('Not allowed.');
  if (!isApprovedStatus(it.status)) fail('Only approved items can be retired.');
  it.status = 'retired';
  it.retiredAt = ctx.now;
  it.reReview = undefined;
  event(s, ctx, actorId, 'retired', 'Taken down / retired', it.id);
}

// ---------------------------------------------------------------------------
// Compliance side

export function assign(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, reviewerId: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  if (u.role !== 'lead' && reviewerId !== u.id) fail('Only a lead can assign items to someone else.');
  const r = userById(s, reviewerId);
  if (!isCompliance(r)) fail(`${r.name} is not a reviewer.`);
  if (it.assigneeId === reviewerId) return;
  it.assigneeId = reviewerId;
  event(s, ctx, actorId, 'assigned', reviewerId === actorId ? `${r.name} took the item` : `Assigned to ${r.name} by ${u.name}`, it.id);
  if (reviewerId !== actorId) notify(s, ctx, [reviewerId], `${it.id} assigned to you: ${it.title}`, it.id);
}

export function startReview(s: ReviewState, ctx: Ctx, actorId: string, itemId: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  startIfQueued(s, ctx, u, it);
}

export function disposeFinding(
  s: ReviewState, ctx: Ctx, actorId: string, itemId: string, key: string,
  status: 'confirmed' | 'dismissed' | 'clear', reason?: DismissReason, note?: string,
) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  startIfQueued(s, ctx, u, it);
  const v = latest(it)!;
  const f = v.precheck.findings.find((x) => x.key === key) ?? fail('Finding not found on the current version.');
  if (status === 'clear') {
    delete v.review.dispositions[key];
    event(s, ctx, u.id, 'finding_cleared', `Cleared decision on ${f.criterionId ?? f.featureId}`, it.id);
    return;
  }
  if (status === 'dismissed' && !reason) fail('Choose a reason for dismissing the finding.');
  if (status === 'dismissed' && f.kind === 'blocking' && !(note?.trim())) fail('Dismissing a blocking finding needs a note explaining why.');
  v.review.dispositions[key] = { status, reason: status === 'dismissed' ? reason : undefined, note: note?.trim() || undefined, by: u.id, at: ctx.now };
  event(s, ctx, u.id, status === 'confirmed' ? 'finding_confirmed' : 'finding_dismissed',
    `${status === 'confirmed' ? 'Confirmed' : `Dismissed (${reason?.replace(/_/g, ' ')})`} ${f.kind} finding ${f.criterionId ?? f.featureId}${note ? `: ${note}` : ''}`, it.id);
}

export function addFinding(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, reasonId: string, note: string, quote?: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  const r = ctx.ref.reasons.find((x) => x.id === reasonId) ?? fail('Choose a reason from the list.');
  if (r.kind === 'acceptance') fail('Choose a problem reason.');
  if (!note.trim()) fail('Describe the problem for the requester.');
  const v = latest(it)!;
  const q = quote?.trim();
  if (q && !normalizeForMatch(v.copy).includes(normalizeForMatch(q))) fail('The quote must be text from the copy, word for word.');
  startIfQueued(s, ctx, u, it);
  v.review.added.push({ id: `A${++s.counters.added}`, reasonId, note: note.trim(), quote: q || undefined, by: u.id, at: ctx.now });
  event(s, ctx, u.id, 'finding_added', `Added finding (missed by automation): ${r.title}`, it.id);
}

export function removeAddedFinding(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, findingId: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  const v = latest(it)!;
  v.review.added = v.review.added.filter((a) => a.id !== findingId);
  event(s, ctx, u.id, 'finding_removed', `Removed added finding ${findingId}`, it.id);
}

export function setChecklist(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, checkId: string, value: boolean) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  startIfQueued(s, ctx, u, it);
  const v = latest(it)!;
  if (!humanChecks(ctx.human, it).some((h) => h.id === checkId)) fail('Checklist item does not apply.');
  v.review.checklist[checkId] = value;
}

export const MAX_ANCHOR_CHARS = 600;

/** Checks that an anchor points at real text in a real version, quoted exactly. */
export function validAnchor(it: Submission, a: CommentAnchor): CommentAnchor {
  const v = it.versions.find((x) => x.n === a.version) ?? fail(`Version ${a.version} doesn't exist.`);
  if (!Number.isInteger(a.start) || !Number.isInteger(a.end) || a.start < 0 || a.end > v.copy.length || a.start >= a.end) fail('The selected text is outside the ad.');
  if (v.copy.slice(a.start, a.end) !== a.quote) fail('The selected text no longer matches the ad.');
  if (!a.quote.trim()) fail('Select some words, not just spaces.');
  if (a.quote.length > MAX_ANCHOR_CHARS) fail(`Select at most ${MAX_ANCHOR_CHARS} characters.`);
  return { version: a.version, start: a.start, end: a.end, quote: a.quote };
}

export function comment(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, text: string, internal: boolean, anchor?: CommentAnchor) {
  const u = userById(s, actorId);
  const it = itemById(s, itemId);
  if (!canSee(s, u, it)) fail('Not allowed.');
  if (internal && !(isCompliance(u) || u.role === 'legal')) fail('Only compliance can write internal notes.');
  if (!text.trim()) fail('Write a message.');
  const a = anchor ? validAnchor(it, anchor) : undefined;
  it.comments.push({ id: `C${++s.counters.comment}`, at: ctx.now, authorId: u.id, text: text.trim(), version: latest(it)?.n ?? 0, internal, ...(a ? { anchor: a } : {}) });
  const on = a ? ` on v${a.version} "${a.quote.length > 60 ? `${a.quote.slice(0, 57)}...` : a.quote}"` : '';
  event(s, ctx, u.id, 'comment', `${internal ? 'Internal note' : 'Comment'} by ${u.name}${on}`, it.id);
  if (isCompliance(u) || u.role === 'legal') { if (!internal) notify(s, ctx, requesterSideIds(s, it), `New comment on ${it.id}`, it.id); }
  else notify(s, ctx, [it.assigneeId], `New comment on ${it.id} from ${u.name}`, it.id);
}

/** What still stands between the current version and an approval. Empty = approvable. */
export function approvalBlockers(s: ReviewState, ctx: Ctx, it: Submission): string[] {
  const out: string[] = [];
  const v = latest(it);
  if (!v) return ['No submitted version.'];
  const d = v.review.dispositions;
  const undecided = [...blocking(v.precheck), ...needsHuman(v.precheck)].filter((f) => !d[f.key]);
  if (undecided.length) out.push(`Decide ${undecided.length} blocking/needs-a-person finding${undecided.length > 1 ? 's' : ''} (confirm or dismiss).`);
  const confirmed = blocking(v.precheck).filter((f) => d[f.key]?.status === 'confirmed');
  if (confirmed.length) out.push(`${confirmed.length} confirmed blocking finding${confirmed.length > 1 ? 's' : ''}: request changes instead.`);
  if (v.review.added.length) out.push(`${v.review.added.length} finding${v.review.added.length > 1 ? 's' : ''} you added: request changes instead.`);
  const unticked = humanChecks(ctx.human, it).filter((h) => !v.review.checklist[h.id]);
  if (unticked.length) out.push(`Tick the ${unticked.length} remaining human checklist item${unticked.length > 1 ? 's' : ''}.`);
  const open = it.escalations.find((e) => !e.resolvedAt);
  if (open) out.push(`Waiting on ${open.to === 'legal' ? 'legal' : 'fair lending'}.`);
  const notCleared = it.escalations.filter((e) => e.resolvedAt && e.outcome === 'not_cleared' && e.resolvedAt >= v.createdAt);
  if (notCleared.length) out.push(`${notCleared[0].to === 'legal' ? 'Legal' : 'Fair lending'} did not clear this version.`);
  return out;
}

export function needsSecondApproval(it: Submission): boolean {
  const v = latest(it);
  return !!v && blocking(v.precheck).some((f) => v.review.dispositions[f.key]?.status === 'dismissed');
}

export function approve(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, opts: { conditions?: string; expiresOn?: string } = {}) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  startIfQueued(s, ctx, u, it);
  const blockers = approvalBlockers(s, ctx, it);
  if (blockers.length) fail(`Can't approve yet: ${blockers.join(' ')}`);
  const v = latest(it)!;
  const conditions = opts.conditions?.trim();
  const expiresOn = opts.expiresOn ?? addMonths(businessToday(s, ctx), s.settings.approvalValidityMonths);
  if (expiresOn <= businessToday(s, ctx)) fail('Expiry must be in the future.');
  const rec: DecisionRecord = {
    outcome: conditions ? 'approved_with_conditions' : 'approved', version: v.n, contentHash: v.contentHash, by: u.id, at: ctx.now,
    conditions: conditions || undefined, expiresOn, referenceVersion: v.precheck.referenceVersion, referenceSha: v.precheck.referenceSha, basis: 'review',
  };
  if (needsSecondApproval(it)) {
    it.pendingDecision = rec;
    it.status = 'pending_second_approval';
    event(s, ctx, u.id, 'second_approval_requested', `Approved by ${u.name}; a dismissed blocking finding needs a lead's second approval`, it.id);
    notify(s, ctx, s.users.filter((x) => x.role === 'lead' && x.id !== u.id).map((x) => x.id), `${it.id} needs your second approval`, it.id);
    return;
  }
  finalizeApproval(s, ctx, it, rec);
}

function finalizeApproval(s: ReviewState, ctx: Ctx, it: Submission, rec: DecisionRecord) {
  it.decisions.push(rec);
  it.status = rec.outcome === 'approved_with_conditions' ? 'approved_with_conditions' : 'approved';
  it.pendingDecision = undefined;
  it.dueBy = undefined;
  it.roundStartedAt = undefined;
  it.launchedAt = undefined;
  event(s, ctx, rec.secondApproval?.by ?? rec.by, 'approved',
    `Version ${rec.version} approved${rec.conditions ? ` with conditions: ${rec.conditions}` : ''}; expires ${rec.expiresOn}; rules ${rec.referenceVersion}`, it.id);
  notify(s, ctx, requesterSideIds(s, it), `${it.id} approved${rec.conditions ? ' with conditions' : ''}`, it.id);
}

export function secondApprove(s: ReviewState, ctx: Ctx, actorId: string, itemId: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  if (u.role !== 'lead') fail('Only a lead can give the second approval.');
  const pending = it.pendingDecision;
  if (it.status !== 'pending_second_approval' || !pending) return fail('Item is not waiting for a second approval.');
  if (pending.by === u.id) fail('The second approval must come from a different person.');
  finalizeApproval(s, ctx, it, { ...pending, secondApproval: { by: u.id, at: ctx.now } });
}

export function declineSecondApproval(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, note: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  if (u.role !== 'lead') fail('Only a lead can decline.');
  if (it.status !== 'pending_second_approval') fail('Item is not waiting for a second approval.');
  if (!note.trim()) fail('Explain why.');
  it.pendingDecision = undefined;
  it.status = 'in_review';
  comment(s, ctx, actorId, itemId, `Second approval declined: ${note.trim()}`, true);
  event(s, ctx, u.id, 'second_approval_declined', `Second approval declined by ${u.name}`, it.id);
  notify(s, ctx, [it.assigneeId], `${it.id}: second approval declined`, it.id);
}

export function requestChanges(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, message: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  startIfQueued(s, ctx, u, it);
  const v = latest(it)!;
  const confirmed = v.precheck.findings.filter((f) => v.review.dispositions[f.key]?.status === 'confirmed');
  if (!confirmed.length && !v.review.added.length && !message.trim()) fail('Confirm or add at least one finding, or write what needs to change.');
  const lines = [
    ...confirmed.map((f) => `- ${f.criterionId ?? f.featureId} ${f.title}${f.evidence[0] ? `: "${f.evidence[0].quote}"` : ''}`),
    ...v.review.added.map((a) => `- ${ctx.ref.reasons.find((r) => r.id === a.reasonId)?.title ?? a.reasonId}: ${a.note}${a.quote ? ` ("${a.quote}")` : ''}`),
  ];
  const text = [message.trim(), lines.length ? `Changes needed on version ${v.n}:\n${lines.join('\n')}` : ''].filter(Boolean).join('\n\n');
  it.comments.push({ id: `C${++s.counters.comment}`, at: ctx.now, authorId: u.id, text, version: v.n, internal: false });
  it.status = 'changes_requested';
  it.dueBy = undefined;
  it.roundStartedAt = undefined;
  event(s, ctx, u.id, 'changes_requested', `Changes requested on version ${v.n} (${confirmed.length} confirmed, ${v.review.added.length} added)`, it.id);
  notify(s, ctx, requesterSideIds(s, it), `${it.id}: changes requested`, it.id);
}

export function reject(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, reasonId: string, note: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  if (!note.trim()) fail('Explain the rejection for the requester.');
  const r = ctx.ref.reasons.find((x) => x.id === reasonId) ?? fail('Choose a reason.');
  startIfQueued(s, ctx, u, it);
  const v = latest(it)!;
  it.decisions.push({
    outcome: 'rejected', version: v.n, contentHash: v.contentHash, by: u.id, at: ctx.now, rejectReasonId: r.id, note: note.trim(),
    referenceVersion: v.precheck.referenceVersion, referenceSha: v.precheck.referenceSha, basis: 'review',
  });
  it.comments.push({ id: `C${++s.counters.comment}`, at: ctx.now, authorId: u.id, text: `Rejected (${r.title}): ${note.trim()}`, version: v.n, internal: false });
  it.status = 'rejected';
  it.dueBy = undefined;
  it.roundStartedAt = undefined;
  event(s, ctx, u.id, 'rejected', `Rejected: ${r.title}`, it.id);
  notify(s, ctx, requesterSideIds(s, it), `${it.id} rejected`, it.id);
}

export function escalate(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, to: Escalation['to'], question: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  requireReviewable(it);
  if (!question.trim()) fail('Write the question for the escalation.');
  startIfQueued(s, ctx, u, it);
  const e: Escalation = { to, question: question.trim(), requestedBy: u.id, requestedAt: ctx.now, dueBy: addBusinessDays(businessToday(s, ctx), s.settings.escalationBusinessDays) };
  it.escalations.push(e);
  it.status = 'escalated';
  event(s, ctx, u.id, 'escalated', `Escalated to ${to === 'legal' ? 'legal' : 'fair lending'} (due ${e.dueBy}): ${e.question}`, it.id);
  notify(s, ctx, s.users.filter((x) => x.role === 'legal').map((x) => x.id), `${it.id} escalated to you: ${it.title}`, it.id);
}

export function resolveEscalation(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, outcome: 'cleared' | 'not_cleared', answer: string) {
  const u = userById(s, actorId);
  if (u.role !== 'legal') fail('Only legal can answer an escalation.');
  const it = itemById(s, itemId);
  const e = it.escalations.find((x) => !x.resolvedAt) ?? fail('No open escalation.');
  if (!answer.trim()) fail('Write the answer.');
  Object.assign(e, { resolvedAt: ctx.now, resolvedBy: u.id, outcome, answer: answer.trim() });
  it.status = 'in_review';
  event(s, ctx, u.id, 'escalation_resolved', `${outcome === 'cleared' ? 'Cleared' : 'Not cleared'} by ${u.name}: ${e.answer}`, it.id);
  notify(s, ctx, [it.assigneeId, e.requestedBy], `${it.id}: escalation answered (${outcome.replace('_', ' ')})`, it.id);
}

export function resolveSpotCheck(s: ReviewState, ctx: Ctx, actorId: string, itemId: string, passed: boolean, note: string) {
  const u = requireCompliance(s, actorId);
  const it = itemById(s, itemId);
  if (it.spotCheck?.status !== 'pending') fail('No pending spot check.');
  if (!passed && !note.trim()) fail('Explain what is wrong.');
  it.spotCheck = { status: passed ? 'passed' : 'failed', by: u.id, at: ctx.now };
  if (passed) {
    event(s, ctx, u.id, 'spot_check_passed', 'Spot check of template approval passed', it.id);
    return;
  }
  it.status = 'changes_requested';
  it.comments.push({ id: `C${++s.counters.comment}`, at: ctx.now, authorId: u.id, text: `Spot check failed; approval withdrawn: ${note.trim()}`, version: latest(it)!.n, internal: false });
  event(s, ctx, u.id, 'approval_withdrawn', `Spot check failed; template approval withdrawn: ${note.trim()}`, it.id);
  notify(s, ctx, requesterSideIds(s, it), `${it.id}: approval withdrawn after spot check`, it.id);
}

export function markNotificationsRead(s: ReviewState, userId: string) {
  for (const n of s.notifications) if (n.userId === userId) n.read = true;
}

export function isExpired(it: Submission, day: string): boolean {
  const d = currentDecision(it);
  return isApprovedStatus(it.status) && !!d?.expiresOn && d.expiresOn <= day;
}

// ---------------------------------------------------------------------------
// Rules administration

export function publishRateChange(s: ReviewState, ctx: Ctx, actorId: string, input: RateChangeInput): RateSheetChange {
  const u = requireCompliance(s, actorId);
  if (u.role !== 'lead') fail('Only a compliance lead can publish rate sheet changes.');
  const impact = rateChangeImpact(s, ctx.ref, input, businessToday(s, ctx));
  if (impact.problems.length) fail(impact.problems.join(' '));
  const change: RateSheetChange = {
    id: `RS-${input.product.replace('_', '-').toUpperCase()}-${input.effectiveFrom}`, ...input,
    publishedBy: u.id, publishedAt: ctx.now, affectedItems: impact.items.map((i) => i.itemId), staleTemplates: impact.templates.map((t) => t.templateId),
  };
  if (s.rateChanges.some((c) => c.id === change.id)) fail('This rate change was already published.');
  s.rateChanges.push(change);
  event(s, ctx, u.id, 'rate_change_published',
    `New ${input.product.replace('_', ' ')} rate sheet from ${input.effectiveFrom}: ${input.aprMin}%-${input.aprMax}% APR. ${impact.items.length} approved items and ${impact.templates.length} templates need updating.`);
  for (const row of impact.items) {
    const it = itemById(s, row.itemId);
    const terms = `${input.aprMin}%-${input.aprMax}% APR${input.introMonths !== undefined ? `, intro ${input.introApr ?? 0}% for ${input.introMonths} months` : ''}${input.annualFee !== undefined ? `, $${input.annualFee} annual fee` : ''}`;
    const reason = `New rate sheet from ${input.effectiveFrom} (${terms}); approved version ${row.version} says ${row.evidence[0] ? `"${row.evidence[0].quote}"` : 'the old terms'}.`;
    it.reReview = { reason, dueBy: input.effectiveFrom, raisedAt: ctx.now, changeId: change.id };
    event(s, ctx, u.id, 're_review_required', `Update required before ${input.effectiveFrom}: ${reason}`, it.id);
    notify(s, ctx, requesterSideIds(s, it), `${it.id} must be updated before ${input.effectiveFrom} (rate change)`, it.id);
  }
  for (const t of impact.templates) {
    const tpl = s.templates.find((x) => x.id === t.templateId)!;
    tpl.status = 'stale';
    tpl.staleReason = `Rate sheet changes on ${input.effectiveFrom}`;
    event(s, ctx, u.id, 'template_stale', `Template ${tpl.id} marked out of date: ${t.message}`);
  }
  return change;
}

export function updateSettings(s: ReviewState, ctx: Ctx, actorId: string, patch: Partial<ReviewState['settings']>) {
  const u = requireCompliance(s, actorId);
  if (u.role !== 'lead') fail('Only a compliance lead can change settings.');
  const next = { ...s.settings, ...patch };
  if (!(next.slaBusinessDaysPerRound >= 1 && next.slaBusinessDaysPerRound <= 15)) fail('SLA must be 1-15 business days.');
  if (!(next.spotCheckRate >= 0 && next.spotCheckRate <= 1)) fail('Spot-check rate must be between 0% and 100%.');
  if (!(next.advisoryCap >= 1 && next.advisoryCap <= 10)) fail('Advisory cap must be 1-10.');
  if (!isTimeZone(next.timeZone)) fail(`Unknown time zone "${next.timeZone}". Use an IANA name such as America/Chicago.`);
  const changed = Object.keys(patch).filter((k) => JSON.stringify(patch[k as keyof typeof patch]) !== JSON.stringify(s.settings[k as keyof typeof s.settings]));
  if (!changed.length) return;
  s.settings = next;
  event(s, ctx, u.id, 'settings_changed', `Settings changed: ${changed.map((k) => `${k} = ${JSON.stringify(next[k as keyof typeof next])}`).join(', ')}`);
}

// ---------------------------------------------------------------------------
// History

/**
 * Records that a history file was imported and replaces the Excel-era baseline with one computed
 * from it. The records themselves are kept apart from the review state. Only a compliance lead
 * can import (or the demo itself, loading its synthetic history).
 */
export function importHistory(s: ReviewState, ctx: Ctx, actorId: string, file: HistoryFile) {
  if (actorId !== SYSTEM) {
    const u = requireCompliance(s, actorId);
    if (u.role !== 'lead') fail('Only a compliance lead can import history.');
  }
  const { from, to } = historyRange(file.records);
  s.history = {
    label: file.label, synthetic: file.synthetic, importedAt: ctx.now, importedBy: actorId, generatedAt: file.generatedAt, asOf: file.asOf,
    records: file.records.length, from, to, sources: file.sources.map(({ path, sha256 }) => ({ path, sha256 })),
  };
  s.baseline = historyBaseline(file.records, file.label);
  event(s, ctx, actorId, 'history_imported',
    `Imported ${file.records.length.toLocaleString('en-US')} past decisions (${from ?? '?'} to ${to ?? '?'}) from ${file.label}; the Excel-era baseline now comes from them`);
}

