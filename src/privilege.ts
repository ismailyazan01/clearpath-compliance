// Controls supporting a counsel-directed audit. Software cannot create privilege; whether
// privilege applies is a legal determination. What the tool does:
//   - refuses to run on real data unless a directing attorney and a matter reference are given,
//   - labels every output as privileged and confidential, prepared at the direction of counsel,
//   - writes outputs owner-only (directory 0700, files 0600),
//   - appends every run and export to an access log.

import { appendFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { userInfo } from 'node:os';

export interface Authorization {
  demo: boolean;
  counsel?: string;
  matter?: string;
  requestedBy?: string;
}

export class AuthorizationError extends Error {}

export function validateAuthorization(a: Authorization): void {
  if (a.demo) return;
  const missing: string[] = [];
  if (!a.counsel?.trim()) missing.push('--counsel "<directing attorney>"');
  if (!a.matter?.trim()) missing.push('--matter "<matter reference>"');
  if (missing.length) {
    throw new AuthorizationError(
      `Refusing to run on real data without ${missing.join(' and ')}. ` +
      'This audit can produce records of past non-compliant approvals; run it at the direction of counsel. ' +
      'Use --demo only with synthetic data.',
    );
  }
}

const PRIV = 'PRIVILEGED & CONFIDENTIAL - ATTORNEY-CLIENT COMMUNICATION / ATTORNEY WORK PRODUCT';

export function banner(a: Authorization): string {
  if (a.demo) return `DEMO - SYNTHETIC DATA ONLY. On real data this reads: ${PRIV}. Prepared at the direction of counsel.`;
  return `${PRIV}. Prepared at the direction of counsel (${a.counsel}) for matter ${a.matter}. Do not forward, copy or discuss outside the privileged group without counsel's approval.`;
}

export function prepareSecureDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

export function writeSecure(path: string, content: string): void {
  writeFileSync(path, content, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export interface AccessLogEntry {
  at: string;
  action: 'audit_run' | 'verification_sample_export';
  osUser: string;
  demo: boolean;
  counsel?: string;
  matter?: string;
  requestedBy?: string;
  outputs: string[];
  inputsDigest?: string;
}

export function appendAccessLog(path: string, entry: Omit<AccessLogEntry, 'osUser' | 'at'> & { at?: string }): void {
  const dir = dirname(path);
  if (!existsSync(dir)) prepareSecureDir(dir);
  let osUser = 'unknown';
  try { osUser = userInfo().username; } catch { /* keep unknown */ }
  const full: AccessLogEntry = { at: entry.at ?? new Date().toISOString(), osUser, ...entry };
  appendFileSync(path, JSON.stringify(full) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}
