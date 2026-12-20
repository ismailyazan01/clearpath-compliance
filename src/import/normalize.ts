// Maps the messy free-text values found in Excel trackers to fixed categories.
// Anything that cannot be mapped is left undefined and reported; it is never guessed.

import type { Channel, Decision, LiveStatus, OfferType, Product } from '../types.js';

const clean = (s: string) =>
  s.normalize('NFKC').toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

export interface StatusResult { decision: Decision; live?: LiveStatus }

export function normalizeStatus(raw: string): StatusResult {
  const s = clean(raw);
  if (!s) return { decision: 'unknown' };
  if (/^(?:not approved|disapproved|rejected|reject|declined|denied|do not run|not cleared)\b/.test(s)) return { decision: 'rejected' };
  if (/^(?:withdrawn|cancell?ed|dropped|killed|abandoned)\b/.test(s)) return { decision: 'withdrawn' };
  if (/^(?:live|in market|running|launched)\b/.test(s)) return { decision: 'approved', live: 'live' };
  if (/^(?:expired|retired|sunset|archived|taken down)\b/.test(s)) return { decision: 'approved', live: 'not_live' };
  if (/^(?:approved|approve|final approved|cleared|ok to run)\b/.test(s)) {
    if (/condition|w\/|\bonly\b|\(|with changes/.test(s)) return { decision: 'approved_with_conditions' };
    return { decision: 'approved' };
  }
  if (/^conditional/.test(s)) return { decision: 'approved_with_conditions' };
  if (/^(?:new|submitted|in review|review|pending|revisions?|rev\b|needs? changes|changes requested|w\/ ?marketing|with marketing|on hold|hold|escalated|with legal|in legal|awaiting|waiting|triage|assigned)/.test(s)) {
    return { decision: 'pending' };
  }
  return { decision: 'unknown' };
}

export function normalizeProduct(raw: string): Product | undefined {
  const s = clean(raw);
  if (!s) return undefined;
  if (/mortgage|home loan|heloc|refi\b|refinance|\bmtg\b|home equity/.test(s)) return 'mortgage';
  if (/credit card|\bcard\b|\bcc\b|balance transfer|cash ?back/.test(s)) return 'credit_card';
  if (/personal loan|\bpl\b|pers\.? ?loan|debt consolidation|installment loan/.test(s)) return 'personal_loan';
  return undefined;
}

export interface OfferTypeResult { offerType?: OfferType; inferred: boolean }

/** Explicit column wins. Otherwise infer from product/description; mortgage defaults to prequalification (per the brief). */
export function normalizeOfferType(explicit: string, productRaw: string, description: string, product?: Product): OfferTypeResult {
  const e = clean(explicit);
  if (e) {
    if (/preq|pre-?qual|check (?:your )?rate|soft pull/.test(e)) return { offerType: 'prequalification', inferred: false };
    if (/product|firm|apply|application|direct|standard|offer/.test(e)) return { offerType: 'product', inferred: false };
  }
  const hint = `${clean(productRaw)} ${clean(description)}`;
  if (/preq|pre-?qual|check (?:your )?rate/.test(hint)) return { offerType: 'prequalification', inferred: true };
  if (!product) return { inferred: true };
  return { offerType: product === 'mortgage' ? 'prequalification' : 'product', inferred: true };
}

export interface ChannelResult { channel?: Channel; platform?: string; partner?: string }

export function normalizeChannel(raw: string, partnerCol = ''): ChannelResult {
  const s = clean(raw);
  const partner = partnerCol.trim() || undefined;
  if (!s) return { partner };
  if (/affiliate|\baff\b|partner|publisher/.test(s)) {
    const m = raw.split(/\s[-\u2010-\u2015:]\s|:\s?/);
    return { channel: 'affiliate', partner: partner ?? (m.length > 1 ? m.slice(1).join(' ').trim() || undefined : undefined) };
  }
  const platform = (re: RegExp, name: string) => (re.test(s) ? name : undefined);
  if (/paid social|social|facebook|\bfb\b|\bmeta\b|instagram|tiktok|reddit|linkedin|youtube|pinterest|snapchat/.test(s)) {
    return {
      channel: 'paid_social', partner,
      platform: platform(/facebook|\bfb\b|\bmeta\b|instagram/, 'meta') ?? platform(/tiktok/, 'tiktok') ?? platform(/reddit/, 'reddit')
        ?? platform(/youtube/, 'youtube') ?? platform(/linkedin/, 'linkedin'),
    };
  }
  if (/paid search|search|\bsem\b|google ads|adwords|\bbing\b|\brsa\b|\bppc\b/.test(s)) {
    return { channel: 'paid_search', partner, platform: platform(/google|adwords/, 'google') ?? platform(/bing|microsoft/, 'bing') };
  }
  if (/\bsms\b|text message|\btexts?\b|\bmms\b/.test(s)) return { channel: 'sms', partner };
  if (/e-?mail|\bem\b|newsletter|\bcrm\b/.test(s)) return { channel: 'email', partner };
  if (/display|banner|programmatic|retarget/.test(s)) return { channel: 'display', partner };
  if (/direct mail|\bdm\b|mailer|postcard|letter|prescreen/.test(s)) return { channel: 'direct_mail', partner };
  if (/\btv\b|radio|\bctv\b|\bott\b|broadcast|podcast/.test(s)) return { channel: 'tv_radio', partner };
  if (/influencer|creator/.test(s)) return { channel: 'influencer', partner };
  if (/push|in-app|app notification/.test(s)) return { channel: 'push', partner };
  if (/landing page|\blp\b|\bweb\b|website|site|\bseo\b|blog/.test(s)) return { channel: 'web', partner };
  return { partner };
}

export function normalizeLive(raw: string): LiveStatus | undefined {
  const s = clean(raw);
  if (!s) return undefined;
  if (/^(?:y|yes|live|true|1|running|in market|on)$/.test(s)) return 'live';
  if (/^(?:n|no|false|0|off|paused|retired|ended|down|not live)$/.test(s)) return 'not_live';
  return undefined;
}

export function normalizeRounds(raw: string): number | undefined {
  const m = clean(raw).match(/\d+/);
  if (!m) return undefined;
  const n = Number(m[0]);
  return n > 0 && n < 100 ? n : undefined;
}

export const isDecided = (d: Decision) => d === 'approved' || d === 'approved_with_conditions' || d === 'rejected';
export const isApproved = (d: Decision) => d === 'approved' || d === 'approved_with_conditions';
