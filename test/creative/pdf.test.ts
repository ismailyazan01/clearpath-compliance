// The PDF reader: pdf.js text layer to lines, with sizes, and notes on what it can't read.
import { describe, expect, it } from 'vitest';
import { layoutPdf, pageLines, readPdf, type PdfItem } from '../../src/creative/pdf.js';
import { ReadError, cleanLine } from '../../src/creative/text.js';
import { makePdf, pdfjs } from './fixtures.js';

const item = (str: string, x: number, y: number, size = 12, eol = false): PdfItem => ({ str, x, y, w: str.length * size * 0.5, size, eol });

describe('laying out text items as lines', () => {
  it('breaks lines where pdf.js marks an end of line or the baseline moves, and spaces items apart where there is a gap', () => {
    const lines = pageLines({ n: 1, images: 0, items: [
      item('Rates from', 50, 700), item('8.99%', 50 + 60 + 5, 700), item('', 0, 700, 12, true),
      item('to 35.99% APR.', 50, 685),
      item('Footnote', 50, 40, 6),
    ] });
    expect(lines).toEqual([
      { page: 1, size: 12, text: 'Rates from 8.99%' },
      { page: 1, size: 12, text: 'to 35.99% APR.' },
      { page: 1, size: 6, text: 'Footnote' },
    ]);
  });

  it('keeps a raised footnote mark on its line, and sizes the line by most of its characters', () => {
    const [l] = pageLines({ n: 1, images: 0, items: [item('8.99% APR', 50, 700, 12), item('1', 50 + 54, 704, 7)] });
    expect(l).toEqual({ page: 1, size: 12, text: '8.99% APR1' });
  });

  it('reports pages without a text layer for a person, and images and small print for the reviewer', () => {
    const e = layoutPdf([
      { n: 1, images: 2, items: [item('Consolidate your debt today with one fixed payment', 50, 700, 24), item('Terms apply', 50, 40, 5.5)] },
      { n: 2, images: 1, items: [] },
      { n: 3, images: 0, items: [] },
    ], 'pdf.js test');
    expect(e.text).toBe('Consolidate your debt today with one fixed payment\nTerms apply');
    expect(e.pages).toBe(3);
    expect(e.notes.map((n) => [n.kind, n.person])).toEqual([['no_text_layer', true], ['empty', false], ['images', false], ['small_text', false]]);
    expect(e.notes[0].message).toMatch(/^Page 2 has no text layer/);
    expect(e.notes[2].message).toBe("Page 1 has 2 images. Text inside images isn't read: the reviewer compares them with the ad text.");
    expect(e.notes[3]).toMatchObject({ message: 'Smallest text: 5.5 pt, on page 1. The largest is 24 pt.', quotes: ['Terms apply'] });
  });

  it('says so when a file has no text at all', () => {
    expect(layoutPdf([{ n: 1, images: 0, items: [] }], 'x').notes).toEqual([expect.objectContaining({ kind: 'empty', person: true })]);
  });

  it('cleans what only the file format adds: ligatures, soft hyphens, odd spaces', () => {
    expect(cleanLine('  Con\u00ADsoli\uFB01ed\u00A0rates\u2009 \u200Bnow¹ ')).toBe('Consolified rates now¹');
  });
});

describe('reading a real PDF with pdf.js', () => {
  it('reads each page, its text sizes and its images', async () => {
    const bytes = await makePdf([
      [
        { text: 'Your holiday, minus the debt', x: 50, y: 700, size: 24, bold: true },
        { text: 'Fixed rates from 8.99% to 35.99% APR.', x: 50, y: 660, size: 12 },
        { image: true, x: 400, y: 600, w: 120, h: 80 },
        { text: 'ClearPath Financial NMLS #1234567', x: 50, y: 40, size: 6 },
      ],
      [{ image: true, x: 0, y: 0, w: 612, h: 792 }],
    ]);
    const e = await readPdf(bytes, pdfjs);
    expect(e.reader).toMatch(/^pdf\.js \d+\.\d+\.\d+$/);
    expect(e.kind).toBe('pdf');
    expect(e.pages).toBe(2);
    expect(e.text).toBe('Your holiday, minus the debt\nFixed rates from 8.99% to 35.99% APR.\nClearPath Financial NMLS #1234567');
    expect(e.lines).toEqual([
      { page: 1, size: 24, text: 'Your holiday, minus the debt' },
      { page: 1, size: 12, text: 'Fixed rates from 8.99% to 35.99% APR.' },
      { page: 1, size: 6, text: 'ClearPath Financial NMLS #1234567' },
    ]);
    expect(e.notes.map((n) => n.kind)).toEqual(['no_text_layer', 'images', 'small_text']);
    expect(e.notes[1].message).toMatch(/^Page 1 has 1 image\./);
  });

  it('gives the same result for the same file', async () => {
    const bytes = await makePdf([[{ text: 'Check your rate', x: 50, y: 700, size: 14 }]]);
    expect(await makePdf([[{ text: 'Check your rate', x: 50, y: 700, size: 14 }]])).toEqual(bytes);
    expect(await readPdf(bytes, pdfjs)).toEqual(await readPdf(bytes, pdfjs));
  });

  it('refuses a file that is not a PDF with a plain message', async () => {
    await expect(readPdf(new TextEncoder().encode('<html>not a pdf</html>'), pdfjs)).rejects.toThrow(ReadError);
    await expect(readPdf(new TextEncoder().encode('<html>not a pdf</html>'), pdfjs)).rejects.toThrow(/isn't a readable PDF/);
  });
});
