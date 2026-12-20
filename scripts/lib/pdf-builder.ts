// Builds PDFs in code (pdf-lib): the demo's sample mailer and the test files. The same input always
// gives the same bytes (fixed dates, no IDs), so the sample and the tests are reproducible.
import { deflateSync, crc32 } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
/** A plain gray PNG, enough for an image on a page. */
export function png(w = 8, h = 8): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0; // 8-bit grayscale
  const raw = Buffer.alloc((w + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0; // filter byte per row
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

export type Draw = { text: string; x: number; y: number; size: number; bold?: boolean } | { image: true; x: number; y: number; w: number; h: number };

/** One entry per page. */
export async function makePdf(pages: Draw[][], title = 'Test', producer = 'ClearPath test fixtures'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const when = new Date('2026-12-01T00:00:00Z');
  doc.setTitle(title); doc.setProducer(producer); doc.setCreator(producer);
  doc.setCreationDate(when); doc.setModificationDate(when);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const image = await doc.embedPng(png());
  for (const items of pages) {
    const page = doc.addPage([612, 792]);
    for (const d of items) {
      if ('image' in d) page.drawImage(image, { x: d.x, y: d.y, width: d.w, height: d.h });
      else page.drawText(d.text, { x: d.x, y: d.y, size: d.size, font: d.bold ? bold : regular });
    }
  }
  return doc.save({ useObjectStreams: true });
}
