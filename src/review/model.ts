// Data model of the review product: the system of record that replaces the Excel tracker and
// the review mailbox. Everything a reviewer or requester does is a typed record plus an
// append-only audit event, so "who approved which version, under which rules" is always answerable.

import type { Channel, OfferType, Product, Span } from '../types.js';

export type Role = 'requester' | 'affiliate_manager' | 'partner' | 'reviewer' | 'lead' | 'legal';

export interface User {
  id: string;
  name: string;
  role: Role;
  title: string;
  /** Products a reviewer is assigned work for. */
  skills?: Product[];
  /** For partner users: the affiliate partner they belong to. */
  partnerId?: string;
}

/** Affiliate partner. Tier 1 submits directly, tier 2 through its affiliate manager, tier 3 may only use approved templates. */
export interface Partner {
  id: string;
  name: string;
  tier: 1 | 2 | 3;
  managerId: string;
  domain: string;
}

export type Status =
  | 'draft'
  | 'submitted'                // waiting in the queue
  | 'in_review'
  | 'changes_requested'        // with the requester
  | 'escalated'                // waiting on legal / fair lending
  | 'pending_second_approval'  // a blocking finding was dismissed: a lead must co-sign
  | 'approved'
  | 'approved_with_conditions'
  | 'rejected'
  | 'withdrawn'
  | 'retired';

export const OPEN_STATUSES: Status[] = ['submitted', 'in_review', 'escalated', 'pending_second_approval'];
export const APPROVED_STATUSES: Status[] = ['approved', 'approved_with_conditions'];

export type FindingKind = 'blocking' | 'advisory' | 'needs_human';

export interface Finding {
  /** Stable across versions: same rule + same quoted text = same finding. */
  key: string;
  kind: FindingKind;
  criterionId?: string;
  featureId?: string;
  title: string;
  message: string;
  citation?: string;
  evidence: Span[];
  fix?: string;
  /** Text the requester can insert with one click (an approved disclosure, opt-out line, etc.). */
  insert?: string;
  /** Set when the finding is about a creative file's own text, not the ad text: evidence offsets are into that file's text. */
  source?: { sha256: string; name: string };
}

export interface AutoCheck { criterionId: string; title: string; status: 'pass' | 'not_triggered'; message: string }

export interface PrecheckResult {
  ruleDate: string;
  referenceVersion: string;
  referenceSha: string;
  findings: Finding[];
  autoChecks: AutoCheck[];
  intake: { field: string; message: string }[];
}

export type DismissReason = 'false_match' | 'not_applicable' | 'acceptable_in_context' | 'already_covered';
export const DISMISS_REASONS: Record<DismissReason, string> = {
  false_match: 'False match',
  not_applicable: 'Not applicable here',
  acceptable_in_context: 'Acceptable in context',
  already_covered: 'Already covered elsewhere in the ad',
};

export interface Disposition {
  status: 'confirmed' | 'dismissed';
  reason?: DismissReason;
  note?: string;
  by: string;
  at: string;
  /** Set when carried over from an earlier version whose quoted text is unchanged. */
  carriedFrom?: number;
}

/** A finding a reviewer adds that the automation missed: the main signal for new rules. */
export interface AddedFinding {
  id: string;
  reasonId: string;
  note: string;
  quote?: string;
  by: string;
  at: string;
}

export interface RequesterResponse { kind: 'explained'; note: string }

export interface Asset {
  name: string;
  bytes: number;
  sha256: string;
  /** Text read from the file (PDF text layer or web page), when it is a kind the app reads. */
  extraction?: Extraction;
  /** Why a PDF or web page couldn't be read (password, damaged file). The file is still fingerprinted. */
  readError?: string;
}

/**
 * Text read from a creative file by a deterministic reader: the PDF's text layer (pdf.js) or a web
 * page's markup. No OCR, no LLM. What the reader can't see (text in images, pages without a text
 * layer, hidden passages) is listed in notes; the ones marked `person` become a needs-a-person finding.
 */
export interface Extraction {
  kind: 'pdf' | 'html';
  /** The reader and its version, e.g. "pdf.js 6.5.438". */
  reader: string;
  pages?: number;
  /** The text as read, one line per line of the file; what "Use as the ad text" copies. */
  text: string;
  /** PDF: the page and text size (points) of each line, for checking fine print. */
  lines?: ExtractedLine[];
  notes: ExtractionNote[];
}
export interface ExtractedLine { page: number; size: number; text: string }
export type ExtractionNoteKind = 'no_text_layer' | 'images' | 'small_text' | 'hidden_text' | 'scripted' | 'alt_text' | 'page_meta' | 'stylesheets' | 'truncated' | 'empty';
export interface ExtractionNote {
  kind: ExtractionNoteKind;
  /** True when a person must look: the text may be incomplete. */
  person: boolean;
  message: string;
  quotes?: string[];
}

export interface Version {
  n: number;
  createdAt: string;
  authorId: string;
  copy: string;
  contentHash: string;
  assets: Asset[];
  /** SHA-256 of the file whose text the requester used as the ad text. The difference between the two is the requester's correction. */
  copySource?: string;
  changeNote?: string;
  precheck: PrecheckResult;
  /** Blocking findings the requester chose to submit with an explanation instead of fixing. */
  responses: Record<string, RequesterResponse>;
  /** Blocking findings seen while drafting that were fixed before submitting. */
  fixedBeforeSubmit: string[];
  review: {
    dispositions: Record<string, Disposition>;
    added: AddedFinding[];
    checklist: Record<string, boolean>;
  };
}

/** The piece of ad text a comment is about: offsets into one version's copy, plus the exact quote. */
export interface CommentAnchor {
  version: number;
  start: number;
  end: number;
  quote: string;
}

export interface Comment {
  id: string;
  at: string;
  authorId: string;
  text: string;
  version: number;
  /** Internal notes are visible to compliance and legal only. */
  internal: boolean;
  /** Set when the comment was made on selected text. */
  anchor?: CommentAnchor;
}

export interface Escalation {
  to: 'legal' | 'fair_lending';
  question: string;
  requestedBy: string;
  requestedAt: string;
  dueBy: string;
  resolvedAt?: string;
  resolvedBy?: string;
  outcome?: 'cleared' | 'not_cleared';
  answer?: string;
}

export interface DecisionRecord {
  outcome: 'approved' | 'approved_with_conditions' | 'rejected';
  version: number;
  contentHash: string;
  by: string;
  at: string;
  conditions?: string;
  expiresOn?: string;
  rejectReasonId?: string;
  note?: string;
  referenceVersion: string;
  referenceSha: string;
  secondApproval?: { by: string; at: string };
  basis?: 'review' | 'template_match';
  templateId?: string;
}

export interface Submission {
  id: string;
  title: string;
  description: string;
  product: Product;
  offerType: OfferType;
  channel: Channel;
  platform?: string;
  partnerId?: string;
  landingPageUrl?: string;
  targetLaunch?: string;
  requesterId: string;
  submittedById: string;
  templateId?: string;
  templateFields?: Record<string, string>;
  createdAt: string;
  submittedAt?: string;
  status: Status;
  assigneeId?: string;
  /** SLA due date for the current round (ISO date). */
  dueBy?: string;
  roundStartedAt?: string;
  versions: Version[];
  comments: Comment[];
  escalations: Escalation[];
  decisions: DecisionRecord[];
  launchedAt?: string;
  retiredAt?: string;
  reReview?: { reason: string; dueBy: string; raisedAt: string; changeId: string };
  spotCheck?: { status: 'pending' | 'passed' | 'failed'; by?: string; at?: string };
  /** First approval waiting for a lead's co-signature (a blocking finding was dismissed). */
  pendingDecision?: DecisionRecord;
  /** Unsubmitted working copy. */
  draft?: { copy: string; assets: Asset[]; copySource?: string; savedAt: string };
}

export interface Template {
  id: string;
  name: string;
  product: Product;
  offerType: OfferType;
  channel: Channel;
  body: string;
  fields: { key: string; label: string; example: string }[];
  approvedBy: string;
  approvedAt: string;
  referenceVersion: string;
  status: 'active' | 'stale';
  staleReason?: string;
}

export interface RateSheetChange {
  id: string;
  product: Product;
  effectiveFrom: string;
  aprMin: number;
  aprMax: number;
  introApr?: number;
  introMonths?: number;
  annualFee?: number;
  publishedBy: string;
  publishedAt: string;
  affectedItems: string[];
  staleTemplates: string[];
}

export interface AuditEvent {
  id: number;
  at: string;
  actorId: string;
  type: string;
  itemId?: string;
  summary: string;
}

export interface Notification {
  id: number;
  userId: string;
  at: string;
  text: string;
  itemId?: string;
  read: boolean;
}

export interface Settings {
  slaBusinessDaysPerRound: number;
  escalationBusinessDays: number;
  approvalValidityMonths: number;
  spotCheckRate: number;
  advisoryCap: number;
  /** Exact matches to an approved template are approved automatically (with spot checks). */
  autoApproveTemplateMatches: boolean;
  /** IANA time zone that business dates are counted in: "today", SLA due dates, rules in effect. */
  timeZone: string;
}

export interface ReviewState {
  schema: 1;
  generatedAt: string;
  users: User[];
  partners: Partner[];
  templates: Template[];
  items: Submission[];
  rateChanges: RateSheetChange[];
  events: AuditEvent[];
  notifications: Notification[];
  settings: Settings;
  counters: { item: number; event: number; notification: number; comment: number; added: number };
  /** Excel-era baseline, computed from the imported history (src/review/history.ts: historyBaseline). */
  baseline?: Baseline;
  /** What history was imported (the records themselves are stored apart: they are large and read-only). */
  history?: HistoryMeta;
}

export interface HistoryMeta {
  label: string;
  synthetic: boolean;
  importedAt: string;
  importedBy: string;
  generatedAt: string;
  asOf: string;
  records: number;
  from?: string;
  to?: string;
  sources: { path: string; sha256: string }[];
}

export interface Baseline {
  source: string;
  decided: number;
  medianBusinessDaysToDecision?: number;
  meanRounds?: number;
  firstPassApprovalRate?: number;
}

export const DEFAULT_SETTINGS: Settings = {
  slaBusinessDaysPerRound: 3,
  escalationBusinessDays: 2,
  approvalValidityMonths: 6,
  spotCheckRate: 0.1,
  advisoryCap: 3,
  autoApproveTemplateMatches: true,
  // ClearPath is headquartered in Austin, Texas.
  timeZone: 'America/Chicago',
};

export const PRODUCT_LABEL: Record<Product, string> = {
  personal_loan: 'Personal loan', credit_card: 'Credit card', mortgage: 'Mortgage',
};
export const OFFER_LABEL: Record<OfferType, string> = { product: 'Product offer', prequalification: 'Prequalification' };
export const CHANNEL_LABEL: Record<Channel, string> = {
  email: 'Email', sms: 'SMS', paid_search: 'Paid search', paid_social: 'Paid social', display: 'Display',
  affiliate: 'Affiliate', direct_mail: 'Direct mail', web: 'Web / landing page', tv_radio: 'TV / radio',
  influencer: 'Influencer', push: 'Push / in-app',
};
export const STATUS_LABEL: Record<Status, string> = {
  draft: 'Draft', submitted: 'In queue', in_review: 'In review', changes_requested: 'Changes requested',
  escalated: 'Escalated', pending_second_approval: 'Awaiting second approval', approved: 'Approved',
  approved_with_conditions: 'Approved with conditions', rejected: 'Rejected', withdrawn: 'Withdrawn', retired: 'Retired',
};
