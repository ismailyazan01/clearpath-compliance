// The web page reader: visible text from the markup, with notes on what it leaves out.
import { describe, expect, it } from 'vitest';
import { DOMParser } from 'linkedom';
import { decodeHtml, readHtml, type DomDocument } from '../../src/creative/html.js';

const read = (html: string) => readHtml(new DOMParser().parseFromString(html, 'text/html') as unknown as DomDocument);
const page = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const kinds = (html: string) => read(html).notes.map((n) => [n.kind, n.person]);

describe('reading a web page', () => {
  it('puts each block on its own line, joins inline text, and breaks lines at <br>', () => {
    const e = read(page('<header><nav><a href="/">Home</a> <a href="/rates">Rates</a></nav></header><h1>One payment.<br>One fixed rate.</h1><p>Rates from <b>8.99%</b>\n   to 35.99% APR.¹</p><ul><li>No fees</li><li>Funds in 1 day</li></ul>'));
    expect(e.text).toBe('Home Rates\nOne payment.\nOne fixed rate.\nRates from 8.99% to 35.99% APR.¹\nNo fees\nFunds in 1 day');
    expect(e).toMatchObject({ kind: 'html', reader: 'ClearPath page reader 1' });
    expect(e.notes).toEqual([]);
  });

  it('starts with the page title and search description, which consumers see in search results', () => {
    const e = read(page('<p>Body</p>', '<title>Debt consolidation | ClearPath</title><meta name="description" content="Check your rate in minutes."><meta property="og:description" content="Check your rate in minutes.">'));
    expect(e.text).toBe('Debt consolidation | ClearPath\nCheck your rate in minutes.\n\nBody');
    expect(e.notes[0]).toMatchObject({ kind: 'page_meta', person: false, message: expect.stringContaining('first 2 lines are the page title and its search description') });
  });

  it('leaves out scripts, styles and form internals, and keeps button labels and table cells', () => {
    const e = read(page('<script>document.write("Guaranteed")</script><style>p{}</style><noscript>Enable JS</noscript><table><tr><th>Term</th><th>APR</th></tr><tr><td>36 months</td><td>8.99%</td></tr></table><form><input type="hidden" value="x"><select><option>Pick</option></select><input type="submit" value="Check your rate"><button>Apply now</button></form><pre>Line one\nLine two</pre>'));
    expect(e.text).toBe('Term APR\n36 months 8.99%\nCheck your rate Apply now\nLine one\nLine two');
    expect(e.notes.map((n) => n.kind)).toEqual(['scripted', 'stylesheets']);
  });

  it('lists hidden passages for a person instead of reading them as visible text', () => {
    const e = read(page('<p>Visible</p><div hidden>Guaranteed approval for everyone.</div><p style="color:red; display: none !important">Secret rate</p><p style="opacity:0">Invisible</p><p style="opacity:0.5">Half visible</p><p style="font-size:0px">Tiny</p><details><summary>Does checking hurt my credit?</summary><p>No, it uses a soft inquiry.</p></details><details open><summary>Open one</summary><p>Shown</p></details>'));
    expect(e.text).toBe('Visible\nHalf visible\nDoes checking hurt my credit?\nOpen one\nShown');
    const hidden = e.notes.find((n) => n.kind === 'hidden_text')!;
    expect(hidden.person).toBe(true);
    expect(hidden.quotes).toEqual(['Guaranteed approval for everyone.', 'Secret rate', 'Invisible', 'Tiny', 'No, it uses a soft inquiry.']);
    expect(hidden.message).toMatch(/^5 passages on the page are hidden/);
  });

  it('counts images and other media it cannot read, and keeps their alt text', () => {
    const e = read(page('<p>Rates from 8.99% to 35.99% APR on approved credit, with no origination fee for most applicants.</p><img src="a.png" alt="Smiling couple"><img src="b.png" alt=""><picture><img src="c.png" alt="Rate badge: 8.99%"></picture><video src="v.mp4"></video><iframe src="x"></iframe><svg><text>Logo</text></svg>'));
    expect(e.text).toBe('Rates from 8.99% to 35.99% APR on approved credit, with no origination fee for most applicants.');
    expect(e.notes).toEqual([
      { kind: 'images', person: false, message: "Not read: 3 images, 1 video, 1 embedded frame, 1 drawing. Text inside them isn't read: the reviewer compares them with the ad text." },
      { kind: 'alt_text', person: false, message: '2 image descriptions (alt text, read aloud by screen readers):', quotes: ['Smiling couple', 'Rate badge: 8.99%'] },
    ]);
  });

  it('asks a person to look when a page builds its text with scripts or has none', () => {
    expect(kinds(page('<div id="root"></div><script src="app.js"></script>'))).toEqual([['empty', true], ['scripted', true]]);
    expect(kinds(page(`<p>${'Plenty of text on the page. '.repeat(10)}</p><script src="app.js"></script>`))).toEqual([['scripted', false]]);
  });
});

describe('decoding a page file', () => {
  it('follows a byte-order mark or the page\'s own charset, and defaults to UTF-8', () => {
    expect(decodeHtml(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('<p>Café</p>')]))).toBe('\uFEFF<p>Café</p>'.slice(1));
    const latin = new Uint8Array([...new TextEncoder().encode('<meta charset="windows-1252"><p>Caf'), 0xe9, ...new TextEncoder().encode(' 8.99%</p>')]);
    expect(decodeHtml(latin)).toBe('<meta charset="windows-1252"><p>Café 8.99%</p>');
    expect(decodeHtml(new TextEncoder().encode('<p>Café</p>'))).toBe('<p>Café</p>');
  });
});
