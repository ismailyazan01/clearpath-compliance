// What the creative files themselves add to the pre-check. The ad text is what the rules read, but
// the approval attaches to the exact files, so the two must not drift apart:
//   - when the requester used a file's text as the ad text, the file's own text is checked too, and
//     anything found in the file but not in the ad text (a claim deleted from the text but still in
//     the PDF, a disclosure added to the text but not to the PDF) is a finding of its own;
//   - what a reader couldn't read (a page with no text layer, hidden passages, a page built by
//     scripts) is one needs-a-person finding per file.
// Pure and deterministic, so the Submit page and workflow.submit get the same findings.

import type { ReferenceData } from '../types.js';
import type { Asset, Finding, PrecheckResult } from './model.js';
import { precheck, type Draft } from './precheck.js';

/** Which kinds of file the app reads: PDFs and saved web pages or HTML emails. */
export function readableKind(name: string, type = ''): 'pdf' | 'html' | undefined {
  if (/\.pdf$/i.test(name) || type === 'application/pdf') return 'pdf';
  if (/\.x?html?$/i.test(name) || type === 'text/html' || type === 'application/xhtml+xml') return 'html';
  return undefined;
}

export const fileFindingKey = (a: Pick<Asset, 'sha256'>, rest: string) => `file|${a.sha256.slice(0, 16)}|${rest}`;

/** The attached file whose text is the ad text, if the requester used one. */
export function copySourceAsset(assets: Asset[], copySource?: string): Asset | undefined {
  return copySource ? assets.find((a) => a.sha256 === copySource && a.extraction) : undefined;
}

/** True when the ad text is not exactly the text read from its file: the requester corrected or changed it. */
export function editedFromFile(copy: string, a?: Asset): boolean {
  return !!a?.extraction && a.extraction.text.trim() !== copy.trim();
}

export function fileFindings(d: Draft, assets: Asset[], copySource: string | undefined, copyFindings: Finding[], ref: ReferenceData, ruleDate: string): Finding[] {
  const out: Finding[] = [];
  for (const a of assets) {
    const person = a.extraction?.notes.filter((n) => n.person) ?? [];
    if (!person.length) continue;
    out.push({
      key: fileFindingKey(a, 'not-read'), kind: 'needs_human', title: `Part of ${a.name} wasn't read`,
      message: `${person.map((n) => n.message).join(' ')} Until a person has checked, the ad text may not be everything the file says.`,
      evidence: [], source: { sha256: a.sha256, name: a.name },
    });
  }
  const src = copySourceAsset(assets, copySource);
  if (src && d.product && d.offerType && d.channel) {
    const inCopy = new Set(copyFindings.map((f) => f.key));
    const fromFile = precheck({ ...d, copy: src.extraction!.text }, ref, ruleDate);
    for (const f of fromFile.findings) {
      if (f.kind === 'needs_human' || inCopy.has(f.key)) continue;
      const missing = f.evidence.length === 0;
      out.push({
        ...f, key: fileFindingKey(src, f.key), insert: undefined, source: { sha256: src.sha256, name: src.name },
        message: missing ? `The file doesn't have this, though the ad text does. ${f.message}` : `The file still says this, though the ad text doesn't.${f.kind === 'advisory' ? ` ${f.message}` : ''}`,
        fix: f.kind === 'blocking' ? 'Change the file itself, upload the new file and use its text. If the reader got the file wrong, explain what the file really says.' : undefined,
      });
    }
  }
  return out;
}

const ORDER = { blocking: 0, needs_human: 1, advisory: 2 };

/** The ad text's pre-check with the files' findings added, in the usual order. */
export function withFileFindings(pc: PrecheckResult, d: Draft, assets: Asset[], copySource: string | undefined, ref: ReferenceData): PrecheckResult {
  const extra = fileFindings(d, assets, copySource, pc.findings, ref, pc.ruleDate);
  if (!extra.length) return pc;
  const findings = [...pc.findings, ...extra].map((f, i) => [f, i] as const)
    .sort(([a, i], [b, j]) => ORDER[a.kind] - ORDER[b.kind] || i - j).map(([f]) => f);
  return { ...pc, findings };
}
