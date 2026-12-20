// Reads the text of a saved web page or HTML email. It walks the parsed page (the browser's own HTML
// parser, DOMParser) and never renders it: no script runs, nothing is fetched. The page title and
// search description come first, because consumers see them in search results and link previews.
//
// Without rendering, only what the markup itself says is known. Text hidden with the `hidden`
// attribute, an inline style or a closed <details> is left out and listed for a person; text that
// the page's stylesheets hide can't be known here, and the notes say so.

import type { Extraction, ExtractionNote } from '../review/model.js';
import { MAX_TEXT, clip, cleanLine, joinLines, plural } from './text.js';

export const HTML_READER = 'ClearPath page reader 1';

// The few DOM features the reader uses, so the browser's DOM and a test DOM both fit.
export interface DomNode { nodeType: number; nodeName: string; nodeValue: string | null; childNodes: ArrayLike<DomNode> }
interface DomElement extends DomNode { getAttribute(name: string): string | null; hasAttribute(name: string): boolean; textContent: string | null }
export interface DomDocument { documentElement: DomNode | null; getElementsByTagName(name: string): ArrayLike<DomNode> }

const SKIP = new Set(['HEAD', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'META', 'LINK', 'BASE', 'SELECT', 'DATALIST', 'OPTION', 'TEXTAREA']);
const MEDIA: Record<string, string> = { IMG: 'image', SVG: 'drawing', CANVAS: 'drawing', VIDEO: 'video', AUDIO: 'audio clip', IFRAME: 'embedded frame', OBJECT: 'embedded object', EMBED: 'embedded object' };
const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE',
  'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LEGEND', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY',
  'TABLE', 'TBODY', 'TFOOT', 'THEAD', 'TR', 'UL', 'BODY', 'HTML', 'CENTER']);
const HIDING_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0*(?:\.0+)?\s*(?:!important\s*)?(?:;|$)|font-size\s*:\s*0*(?:\.0+)?(?:px|pt|em|rem|%)?\s*(?:!important\s*)?(?:;|$))/i;
const BUTTON_INPUTS = new Set(['submit', 'button', 'reset']);

const tag = (n: DomNode) => n.nodeName.toUpperCase();
const el = (n: DomNode) => n as DomElement;
const attr = (n: DomNode, a: string) => el(n).getAttribute?.(a) ?? null;

/** Decodes a page's bytes: a byte-order mark, then a <meta charset> near the top, else UTF-8. */
export function decodeHtml(bytes: Uint8Array): string {
  const bom = (a: number, b: number, c?: number) => bytes[0] === a && bytes[1] === b && (c === undefined || bytes[2] === c);
  let label = bom(0xef, 0xbb, 0xbf) ? 'utf-8' : bom(0xff, 0xfe) ? 'utf-16le' : bom(0xfe, 0xff) ? 'utf-16be' : undefined;
  if (!label) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
    label = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w:.-]+)/i)?.[1] ?? 'utf-8';
  }
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

function isHidden(n: DomNode, closedDetails: boolean): boolean {
  if (closedDetails && tag(n) !== 'SUMMARY') return true;
  if (el(n).hasAttribute?.('hidden')) return true;
  if (tag(n) === 'INPUT' && (attr(n, 'type') ?? '').toLowerCase() === 'hidden') return true;
  return HIDING_STYLE.test(attr(n, 'style') ?? '');
}

/** All text under a node, skipping what is never shown (scripts, styles), on one line. */
function textUnder(n: DomNode): string {
  if (n.nodeType === 3) return n.nodeValue ?? '';
  if (n.nodeType !== 1 || SKIP.has(tag(n))) return '';
  if (tag(n) === 'IMG') return attr(n, 'alt') ?? '';
  return Array.from(n.childNodes).map(textUnder).join(BLOCK.has(tag(n)) ? ' ' : '');
}

export function readHtml(doc: DomDocument): Extraction {
  const lines: string[] = [];
  let cur = '';
  const flush = () => { const t = cleanLine(cur); if (t) lines.push(t); cur = ''; };
  const hidden: string[] = [];
  const media = new Map<string, number>();
  const alts: string[] = [];

  const walk = (n: DomNode, pre: boolean, closedDetails = false): void => {
    if (n.nodeType === 3) {
      const v = n.nodeValue ?? '';
      if (!pre) { cur += v; return; }
      const parts = v.split('\n');
      parts.forEach((p, i) => { if (i) flush(); cur += p; });
      return;
    }
    if (n.nodeType !== 1) return;
    const t = tag(n);
    if (SKIP.has(t)) return;
    if (isHidden(n, closedDetails)) { const h = cleanLine(textUnder(n)); if (h) hidden.push(h); return; }
    if (MEDIA[t]) {
      media.set(MEDIA[t], (media.get(MEDIA[t]) ?? 0) + 1);
      const alt = cleanLine(attr(n, 'alt') ?? '');
      if (t === 'IMG' && alt) alts.push(alt);
      return;
    }
    if (t === 'INPUT') {
      const type = (attr(n, 'type') ?? 'text').toLowerCase();
      if (type === 'image') { media.set('image', (media.get('image') ?? 0) + 1); const alt = cleanLine(attr(n, 'alt') ?? ''); if (alt) alts.push(alt); }
      else if (BUTTON_INPUTS.has(type)) cur += ` ${attr(n, 'value') ?? ''} `;
      return;
    }
    if (t === 'BR') { flush(); return; }
    const block = BLOCK.has(t);
    if (block) flush();
    if (t === 'TD' || t === 'TH') cur += ' ';
    const closed = t === 'DETAILS' && !el(n).hasAttribute?.('open');
    for (const c of Array.from(n.childNodes)) walk(c, pre || t === 'PRE', closed);
    if (t === 'TD' || t === 'TH') cur += ' ';
    if (block) flush();
  };
  if (doc.documentElement) walk(doc.documentElement, false);
  flush();

  const title = cleanLine(Array.from(doc.getElementsByTagName('title')).map((n) => el(n).textContent ?? '')[0] ?? '');
  const descriptions: string[] = [];
  for (const m of Array.from(doc.getElementsByTagName('meta'))) {
    const key = (attr(m, 'name') ?? attr(m, 'property') ?? '').toLowerCase();
    const content = cleanLine(attr(m, 'content') ?? '');
    if (content && ['description', 'og:description', 'twitter:description'].includes(key) && !descriptions.includes(content) && content !== title) descriptions.push(content);
  }
  const top = [title, ...descriptions].filter(Boolean);
  const bodyChars = lines.join('').replace(/\s/g, '').length;
  const scripts = Array.from(doc.getElementsByTagName('script')).filter((n) => !/json/i.test(attr(n, 'type') ?? '')).length;
  const stylesheets = Array.from(doc.getElementsByTagName('style')).length + Array.from(doc.getElementsByTagName('link')).filter((l) => /stylesheet/i.test(attr(l, 'rel') ?? '')).length;

  const notes: ExtractionNote[] = [];
  if (top.length) notes.push({ kind: 'page_meta', person: false, message: `The first ${top.length === 1 ? 'line is the page title' : `${top.length} lines are the page title and its search description`}: consumers see ${top.length === 1 ? 'it' : 'them'} in search results and link previews.` });
  if (hidden.length) {
    const one = hidden.length === 1;
    notes.push({
      kind: 'hidden_text', person: true, quotes: hidden.slice(0, 5).map((h) => clip(h)),
      message: `${plural(hidden.length, 'passage')} on the page ${one ? 'is' : 'are'} hidden (by the hidden attribute, an inline style or a closed section) and left out of the text. A person checks whether visitors can open ${one ? 'it' : 'them'}, and what ${one ? 'it says' : 'they say'}.`,
    });
  }
  if (!bodyChars) notes.push({ kind: 'empty', person: true, message: 'No text found in the page body. A person checks what the page shows.' });
  if (scripts) {
    notes.push(bodyChars < 200
      ? { kind: 'scripted', person: true, message: `The page runs ${plural(scripts, 'script')} and has little text in the file: it probably adds its text when it loads. Save the page after it has loaded (Save as, "Web page, complete"), or a person reads the live page.` }
      : { kind: 'scripted', person: false, message: `The page runs ${plural(scripts, 'script')}. Text a script adds after the page loads isn't in the file; the reviewer checks the live page.` });
  }
  if (media.size) {
    const list = [...media].map(([k, v]) => plural(v, k)).join(', ');
    notes.push({ kind: 'images', person: false, message: `Not read: ${list}. Text inside them isn't read: the reviewer compares them with the ad text.` });
  }
  if (alts.length) notes.push({ kind: 'alt_text', person: false, message: `${plural(alts.length, 'image description')} (alt text, read aloud by screen readers):`, quotes: alts.slice(0, 8).map((a) => clip(a)) });
  if (stylesheets) notes.push({ kind: 'stylesheets', person: false, message: 'The page\'s stylesheets aren\'t applied here, so text they hide or shrink is read as ordinary text.' });

  let text = joinLines([...top, ...(top.length ? [''] : []), ...lines]);
  if (text.length > MAX_TEXT) {
    text = text.slice(0, MAX_TEXT);
    notes.push({ kind: 'truncated', person: true, message: `The page has more text than an ad usually does: only the first ${MAX_TEXT.toLocaleString('en-US')} characters were kept. Check it is the right file; a person reads the rest.` });
  }
  return { kind: 'html', reader: HTML_READER, text, notes };
}
