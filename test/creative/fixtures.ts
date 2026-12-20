// Test PDFs are built in code (scripts/lib/pdf-builder.ts), so each test says exactly what is on each page.
import * as pdfjsModule from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PdfJsLike } from '../../src/creative/pdf.js';

export { makePdf, png, type Draw } from '../../scripts/lib/pdf-builder.js';
export const pdfjs = pdfjsModule as unknown as PdfJsLike;
