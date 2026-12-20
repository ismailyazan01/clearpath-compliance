// The demo's sample creative files read the way the demo and its tour say they do.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DOMParser } from 'linkedom';
import { decodeHtml, readHtml, type DomDocument } from '../../src/creative/html.js';
import { SAMPLE_MAILER } from '../../src/review/demo/sample-extraction.js';
import { mailerAsset } from '../../scripts/sample-extraction.js';

describe('sample creative', () => {
  it('the seeded mailer is exactly what the PDF reader gives today (rerun scripts/sample-extraction.ts if not)', async () => {
    expect(await mailerAsset()).toEqual(SAMPLE_MAILER);
    const e = SAMPLE_MAILER.extraction!;
    expect(e.text).toContain("You're pre-approved!");
    expect(e.notes.map((n) => [n.kind, n.person])).toEqual([['no_text_layer', true], ['images', false], ['small_text', false]]);
  });

  it('the sample landing page has its title first, a hidden guarantee, and images and scripts it can\'t read', () => {
    const html = decodeHtml(readFileSync(resolve(__dirname, '..', '..', 'samples', 'creative', 'landing-page.html')));
    const e = readHtml(new DOMParser().parseFromString(html, 'text/html') as unknown as DomDocument);
    expect(e.text.split('\n').slice(0, 3)).toEqual(['Debt consolidation loans | ClearPath Financial', 'Check your rate in minutes. Fixed rates from 8.99% to 35.99% APR.', '']);
    expect(e.text).toContain('8.99% to 35.99% 24 to 60 months $2,000 to $40,000');
    expect(e.text).not.toContain('guaranteed');
    const hidden = e.notes.find((n) => n.kind === 'hidden_text')!;
    expect(hidden.quotes).toEqual(["Checking your rate uses a soft credit inquiry, which won't affect your credit score.", 'Approval is guaranteed for every applicant who checks their rate.']);
    expect(e.notes.map((n) => n.kind)).toEqual(['page_meta', 'hidden_text', 'scripted', 'images', 'alt_text', 'stylesheets']);
    expect(e.notes.find((n) => n.kind === 'scripted')!.message).toMatch(/^The page runs 2 scripts\./);
  });
});
