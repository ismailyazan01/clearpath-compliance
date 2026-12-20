// Core types for the historical consistency audit.

export const PRODUCTS = ['personal_loan', 'credit_card', 'mortgage'] as const;
export type Product = (typeof PRODUCTS)[number];

export const OFFER_TYPES = ['product', 'prequalification'] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

export const CHANNELS = [
  'email', 'sms', 'paid_search', 'paid_social', 'display', 'affiliate',
  'direct_mail', 'web', 'tv_radio', 'influencer', 'push',
] as const;
export type Channel = (typeof CHANNELS)[number];

/** Final decision recorded for an item. Only approved / approved_with_conditions / rejected are decisions. */
export type Decision =
  | 'approved' | 'approved_with_conditions' | 'rejected'
  | 'withdrawn' | 'pending' | 'unknown';

export type LiveStatus = 'live' | 'possibly_live' | 'not_live' | 'unknown';

export interface SourceRef { file: string; sheet?: string; row?: number }

/** A quoted span of original (un-normalized) text. Offsets are UTF-16 indexes into the original. */
export interface Span { start: number; end: number; quote: string }

export interface DataIssue {
  itemId?: string;
  source?: SourceRef;
  code: string;
  message: string;
}

/** Informational issues are recorded assumptions; everything else is a warning a person should look at. */
export const INFO_ISSUE_CODES = new Set([
  'offer_type_inferred', 'date_year_inferred', 'decision_date_fallback', 'columns_unmapped', 'email_multi_linked',
]);

export interface EmailMessage {
  file: string;
  messageId?: string;
  date?: string;          // ISO datetime
  from: string;           // address, lowercased
  fromName?: string;
  to: string[];
  subject: string;
  body: string;
  isCompliance: boolean;  // sent by a compliance reviewer / mailbox
  linkedBy: 'id_in_subject' | 'id_in_body' | 'manual' | 'reply_thread';
  inReplyTo?: string;
  references?: string[];
}

export interface HistoricalItem {
  id: string;
  idGenerated: boolean;
  source: SourceRef;
  raw: Record<string, string>;
  dateIn?: string;          // ISO date
  decisionDate?: string;    // ISO date (approved/decision date; falls back to dateIn with an issue logged)
  decisionDateSource?: 'approved_date' | 'date_in';
  requester?: string;
  reviewer?: string;
  product?: Product;
  offerType?: OfferType;
  offerTypeInferred: boolean;
  channel?: Channel;
  platform?: string;
  partner?: string;
  description?: string;
  statusRaw: string;
  decision: Decision;
  rounds?: number;
  notes?: string;
  copyText?: string;
  copySource?: 'tracker' | 'file';
  live: LiveStatus;
  liveSource?: string;
  expiresOn?: string;
  emails: EmailMessage[];
}

// ---------------------------------------------------------------------------
// Reference data (rules as data)

export interface CompanyInfo {
  name: string;
  nmlsId: string;
  postalAddress: string;
  complianceMailboxes: string[];
  complianceDomains: string[];
  performsCreditCheck: boolean;
}

export interface RateSheet {
  product: Product;
  effectiveFrom: string;
  effectiveTo?: string;
  aprMin?: number;
  aprMax?: number;
  introApr?: number;
  introMonths?: number;
  annualFee?: number;
}

export interface DisclosureDef {
  id: string;
  version: string;
  category: string;
  text: string;
  effectiveFrom: string;
  effectiveTo?: string;
}

export interface Applicability {
  products?: Product[];
  offerTypes?: OfferType[];
  channels?: Channel[];
}

export interface CriterionDef {
  id: string;
  title: string;
  check: string;
  params?: Record<string, unknown>;
  appliesTo: Applicability;
  effectiveFrom: string;
  effectiveTo?: string;
  citation: string;
}

export interface JudgmentFeatureDef { id: string; title: string; pattern: string }

export type ReasonKind = 'hard' | 'judgment' | 'process' | 'acceptance';
export interface ReasonDef {
  id: string;
  kind: ReasonKind;
  title: string;
  criteria?: string[];
  features?: string[];
  patterns: string[];
}

export interface PolicyPeriod { id: string; from: string; to?: string; note?: string }

export interface PhraseConfig {
  negationTokens: string[];
  negationWindowTokens: number;
  negatedAfterPattern: string;
  approvalPattern: string;
  banned: { id: string; pattern: string; negatable: boolean }[];
  rateContextPattern: string;
  nonRateContextPattern: string;
  rateContextWindow: number;
  aprPattern: string;
  introPattern: string;
  promoPeriodPattern: string;
  gotoPattern: string;
  paymentPattern: string;
  termPattern: string;
  exampleMarkerPattern: string;
  exampleWindow: number;
  nmlsPattern: string;
  annualFeePatterns: { none: string; amount: string };
  creditImpactPattern: string;
  smsOptOutPattern: string;
  unsubscribePattern: string;
  affiliateDisclosurePattern: string;
}

export interface ExceptionPatterns {
  legal_signoff: string[];
  documented_exception: string[];
  conditional: string[];
}

export interface ReferenceData {
  dir: string;
  version: string;
  sha256: string;         // hash over all reference files, recorded in the manifest
  files: { name: string; sha256: string }[];
  company: CompanyInfo;
  rateSheets: RateSheet[];
  disclosures: DisclosureDef[];
  criteria: CriterionDef[];
  judgmentFeatures: JudgmentFeatureDef[];
  reasons: ReasonDef[];
  policyPeriods: PolicyPeriod[];
  phrases: PhraseConfig;
  exceptions: ExceptionPatterns;
}

// ---------------------------------------------------------------------------
// Check results

export type CriterionStatus =
  | 'pass'            // triggered and satisfied
  | 'fail'            // triggered and not satisfied
  | 'not_triggered'   // applies, but the condition it checks never occurs in the copy
  | 'not_applicable'  // does not apply to this segment or was not in effect on the decision date
  | 'not_assessable'; // could not be evaluated (missing reference data, etc.) -> needs a human

export interface CriterionResult {
  criterionId: string;
  status: CriterionStatus;
  message: string;
  evidence: Span[];
}

export type HardStatus = 'pass' | 'fail' | 'not_assessed';

export interface HardCheckResult {
  status: HardStatus;
  notAssessedReason?: string;
  results: CriterionResult[];
  failedCriteria: string[];
  passedCriteria: string[];
}

export interface FeatureHit { featureId: string; evidence: Span[] }

export type LabelMethod = 'deterministic' | 'llm';
export interface ReasonLabel {
  reasonId: string;
  method: LabelMethod;
  source: string;          // "notes" or email file name
  quote: string;           // verbatim text from the source
  segment: string;         // the full sentence/line the quote came from
  verification?: 'correct' | 'incorrect';
}

export interface ExceptionEvidence {
  kind: 'legal_signoff' | 'documented_exception' | 'conditional';
  source: string;
  quote: string;
}

export interface JudgmentScore {
  eligible: boolean;
  ineligibleReason?: string;
  fold?: number;
  pApprove?: number;
  pObserved?: number;
  support?: { minFeatureSupport: number; segmentSupport: number; ok: boolean };
  contributions?: { feature: string; weight: number }[];
  comparable?: { n: number; approvals: number; rate: number; ci: [number, number] };
  flagged: boolean;
  direction?: 'approved_against_pattern' | 'rejected_against_pattern';
  insufficientData: boolean;
}

export type FlagKind = 'hard_rule_approval' | 'approved_against_pattern' | 'rejected_against_pattern';
export type FlagTier = 'critical' | 'high' | 'medium' | 'low';

export interface Flag {
  itemId: string;
  kind: FlagKind;
  tier: FlagTier;
  disposition: 'open' | 'documented_exception_verify';
  live: LiveStatus;
  reviewer?: string;
  decisionDate?: string;
  product?: Product;
  offerType?: OfferType;
  channel?: Channel;
  summary: string;
  failedCriteria: string[];
  /** quote: verbatim text from the copy. missing: what the rule required and the copy lacks (no quote possible). */
  evidence: { criterionId?: string; feature?: string; quote?: string; missing?: string }[];
  exceptions: ExceptionEvidence[];
  pObserved?: number;
}

export interface ItemFinding {
  item: Omit<HistoricalItem, 'raw' | 'emails'> & { emailFiles: string[]; lastComplianceEmail?: string };
  hard: HardCheckResult;
  features: FeatureHit[];
  reasons: ReasonLabel[];
  exceptions: ExceptionEvidence[];
  judgment: JudgmentScore;
  policyPeriod?: string;
  labelStatus: 'clean' | 'inconsistent_hard' | 'inconsistent_judgment' | 'documented_exception' | 'not_assessed' | 'no_decision';
}
