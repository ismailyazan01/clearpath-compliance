// Reads an attached creative file in the browser: fingerprint always; text for PDFs and web pages.
// pdf.js (about 1.7 MB) is served next to the app and loaded the first time a PDF is attached.

import type { Asset } from '../../../src/review/model.js';
import { readableKind } from '../../../src/review/creative.js';
import { readPdf, type PdfJsLike } from '../../../src/creative/pdf.js';
import { decodeHtml, readHtml, type DomDocument } from '../../../src/creative/html.js';
import { ReadError } from '../../../src/creative/text.js';
import { sha256Bytes } from '../../../src/util/sha256.js';

export const MAX_FILE_BYTES = 25_000_000;

/** Opened from a file, the browser won't load pdf.js or the samples; served over the web it will. */
export const servedOverWeb = () => /^https?:$/.test(window.location.protocol);

let pdfjs: Promise<PdfJsLike> | undefined;
function loadPdfJs(): Promise<PdfJsLike> {
  if (!servedOverWeb()) return Promise.reject(new ReadError('PDFs are read when the app is served over the web, as on the live site. Opened from a file, the browser blocks the PDF reader.'));
  pdfjs ??= (async () => {
    const base = new URL('./vendor/pdfjs/', document.baseURI);
    const mod = await import(/* @vite-ignore */ new URL('pdf.min.js', base).href);
    mod.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', base).href;
    return mod as PdfJsLike;
  })().catch((e) => { pdfjs = undefined; throw new ReadError(`The PDF reader didn't load (${(e as Error).message}). Check the connection and attach the file again.`); });
  return pdfjs;
}

export async function readCreative(file: File): Promise<Asset> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const asset: Asset = { name: file.name, bytes: file.size, sha256: sha256Bytes(bytes) };
  const kind = readableKind(file.name, file.type);
  try {
    if (kind === 'pdf') asset.extraction = await readPdf(bytes, await loadPdfJs());
    if (kind === 'html') asset.extraction = readHtml(new DOMParser().parseFromString(decodeHtml(bytes), 'text/html') as unknown as DomDocument);
  } catch (e) {
    asset.readError = e instanceof ReadError ? e.message : `The file couldn't be read: ${(e as Error).message}`;
  }
  return asset;
}

/** One of the demo's sample files (built into dist/samples/), as if the requester had attached it. */
export async function sampleFile(name: string, type: string): Promise<File> {
  const res = await fetch(new URL(`./samples/${name}`, document.baseURI));
  if (!res.ok) throw new Error(`The sample ${name} isn't available (${res.status}).`);
  return new File([await res.blob()], name, { type });
}
