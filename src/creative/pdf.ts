// Reads the text layer of a PDF with pdf.js (Mozilla's PDF engine, the one in Firefox). Deterministic:
// the same file gives the same text, lines and notes every time. No OCR: a page that is a picture
// of text has no text layer, and that is reported for a person instead of guessed at.
//
// pdf.js is passed in, so the browser can load it only when a PDF is attached and Node tests can use
// its legacy build. The layout step (items to lines) is a pure function, tested on its own.

import type { Extraction, ExtractedLine, ExtractionNote } from '../review/model.js';
import { MAX_TEXT, ReadError, clip, cleanLine, joinLines, listOf, plural } from './text.js';

export interface PdfItem { str: string; x: number; y: number; w: number; size: number; eol: boolean }
export interface PdfPageText { n: number; items: PdfItem[]; images: number }

/** The parts of the pdf.js module the reader uses. */
export interface PdfJsLike {
  version: string;
  OPS: Record<string, number>;
  getDocument(src: Record<string, unknown>): { promise: Promise<PdfDocLike>; destroy(): Promise<void> };
}
interface PdfDocLike { numPages: number; getPage(n: number): Promise<PdfPageLike> }
interface PdfPageLike {
  getTextContent(): Promise<{ items: unknown[] }>;
  getOperatorList(): Promise<{ fnArray: number[] }>;
  cleanup?(): unknown;
}
interface PdfTextItem { str: string; transform: number[]; width: number; hasEOL?: boolean }

export const MAX_PDF_PAGES = 30;
/** A page with fewer letters and digits than this, and an image, is treated as a picture of text. */
const MIN_PAGE_CHARS = 20;
const IMAGE_OPS = ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintImageXObjectRepeat',
  'paintInlineImageXObjectGroup', 'paintImageMaskXObjectGroup', 'paintImageMaskXObjectRepeat'];

const alnum = (s: string) => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Items in content-stream order become lines: a new line where pdf.js marks an end of line or the
 * baseline moves by more than half the text size; a space where there is a gap between items.
 * A line's size is the size most of its characters are set in (a footnote mark doesn't count).
 */
export function pageLines(p: PdfPageText): ExtractedLine[] {
  const out: ExtractedLine[] = [];
  let cur: { text: string; y: number; endX: number; max: number; sizes: Map<number, number> } | undefined;
  const flush = () => {
    if (cur) {
      const text = cleanLine(cur.text);
      if (text) {
        const size = [...cur.sizes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
        out.push({ page: p.n, size, text });
      }
    }
    cur = undefined;
  };
  for (const it of p.items) {
    const blank = !it.str.trim();
    if (cur && !blank && Math.abs(it.y - cur.y) > 0.5 * Math.max(it.size, cur.max, 1)) flush();
    if (blank) {
      if (cur && it.str) { cur.text += ' '; cur.endX = it.x + it.w; }
      if (it.eol) flush();
      continue;
    }
    if (!cur) cur = { text: '', y: it.y, endX: it.x, max: 0, sizes: new Map() };
    else if (it.x - cur.endX > 0.2 * it.size && !/\s$/.test(cur.text)) cur.text += ' ';
    cur.text += it.str;
    cur.endX = it.x + it.w;
    cur.max = Math.max(cur.max, it.size);
    const size = round1(it.size);
    cur.sizes.set(size, (cur.sizes.get(size) ?? 0) + Math.max(1, alnum(it.str)));
    if (it.eol) flush();
  }
  flush();
  return out;
}

const pagesWord = (ns: number[]) => `${ns.length === 1 ? 'Page' : 'Pages'} ${listOf(ns)}`;

export function layoutPdf(pages: PdfPageText[], reader: string, totalPages = pages.length): Extraction {
  const lines: ExtractedLine[] = [];
  const text: string[] = [];
  const noText: number[] = [];
  const blank: number[] = [];
  const withImages: number[] = [];
  let images = 0;
  for (const p of pages) {
    const pl = pageLines(p);
    const chars = pl.reduce((a, l) => a + alnum(l.text), 0);
    if (chars < MIN_PAGE_CHARS && p.images > 0) noText.push(p.n);
    else if (chars === 0) blank.push(p.n);
    else if (p.images > 0) { withImages.push(p.n); images += p.images; }
    lines.push(...pl);
    text.push(...pl.map((l) => l.text), '');
  }
  const notes: ExtractionNote[] = [];
  if (noText.length) {
    notes.push({
      kind: 'no_text_layer', person: true,
      message: `${pagesWord(noText)} ${noText.length === 1 ? 'has' : 'have'} no text layer: probably a scan or a picture of text, which this reader doesn't read. A person reads ${noText.length === 1 ? 'it' : 'them'} and checks the ad text includes everything on ${noText.length === 1 ? 'it' : 'them'}.`,
    });
  }
  if (!lines.length && !noText.length) notes.push({ kind: 'empty', person: true, message: 'No text found in the file. A person checks what it shows.' });
  else if (blank.length) notes.push({ kind: 'empty', person: false, message: `${pagesWord(blank)} ${blank.length === 1 ? 'is' : 'are'} blank.` });
  if (withImages.length) {
    notes.push({
      kind: 'images', person: false,
      message: `${pagesWord(withImages)} ${withImages.length === 1 ? 'has' : 'have'} ${plural(images, 'image')}. Text inside images isn't read: the reviewer compares them with the ad text.`,
    });
  }
  const sized = lines.filter((l) => alnum(l.text) >= 3 && l.size > 0);
  if (sized.length) {
    const min = sized.reduce((a, l) => (l.size < a.size ? l : a));
    const max = Math.max(...sized.map((l) => l.size));
    if (min.size < max) notes.push({ kind: 'small_text', person: false, message: `Smallest text: ${min.size} pt, on page ${min.page}. The largest is ${max} pt.`, quotes: [clip(min.text)] });
  }
  let joined = joinLines(text);
  if (totalPages > pages.length || joined.length > MAX_TEXT) {
    const why = totalPages > pages.length ? `only the first ${pages.length} of its ${totalPages} pages were read` : `only the first ${MAX_TEXT.toLocaleString('en-US')} characters were kept`;
    joined = joined.slice(0, MAX_TEXT);
    notes.push({ kind: 'truncated', person: true, message: `The file is longer than an ad usually is: ${why}. Check it is the right file; a person reads the rest.` });
  }
  return { kind: 'pdf', reader, pages: totalPages, text: joined, lines, notes };
}

function readError(e: unknown): ReadError {
  const name = (e as { name?: string })?.name;
  if (name === 'PasswordException') return new ReadError('The PDF is password-protected, so it can\'t be read. Upload a copy without a password.');
  if (name === 'InvalidPDFException') return new ReadError('The file isn\'t a readable PDF. It may be damaged, or not a PDF.');
  return new ReadError(`The PDF couldn't be read: ${(e as Error)?.message ?? String(e)}`);
}

/** Reads a PDF's text layer page by page (at most MAX_PDF_PAGES), and counts the images on each page. */
export async function readPdf(data: Uint8Array, pdfjs: PdfJsLike): Promise<Extraction> {
  // A copy: pdf.js takes over the buffer it is given. Scripts in the PDF are never run.
  const task = pdfjs.getDocument({ data: data.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, verbosity: 0 });
  let doc: PdfDocLike;
  try { doc = await task.promise; } catch (e) { await task.destroy().catch(() => undefined); throw readError(e); }
  try {
    const imageOps = new Set(IMAGE_OPS.map((k) => pdfjs.OPS[k]).filter((x) => x !== undefined));
    const pages: PdfPageText[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES); n++) {
      const page = await doc.getPage(n);
      const [content, ops] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
      const items = (content.items as Partial<PdfTextItem>[]).filter((i): i is PdfTextItem => typeof i.str === 'string' && Array.isArray(i.transform)).map((i) => ({
        str: i.str, x: i.transform[4], y: i.transform[5], w: i.width ?? 0, size: Math.hypot(i.transform[2], i.transform[3]), eol: !!i.hasEOL,
      }));
      pages.push({ n, items, images: ops.fnArray.filter((f) => imageOps.has(f)).length });
      page.cleanup?.();
    }
    return layoutPdf(pages, `pdf.js ${pdfjs.version}`, doc.numPages);
  } catch (e) {
    throw e instanceof ReadError ? e : readError(e);
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
