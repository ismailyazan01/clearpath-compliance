// The demo's sample creative, so anyone can try file reading without a ClearPath file at hand:
//   holiday-mailer.pdf  a personal-loan prequalification mailer. Page 1 has a text layer with one
//                       problem ("You're pre-approved!") and an image; page 2 is a scanned reply card
//                       with no text layer, which the reader reports for a person.
//   landing-page.html   samples/creative/landing-page.html, a saved web page with a title and search
//                       description, a hidden FAQ answer, images, a script and a stylesheet.
// Fictional: ClearPath Financial and its details are made up.

import { makePdf } from './pdf-builder.js';

export const MAILER_NAME = 'holiday-mailer.pdf';
export const LANDING_NAME = 'landing-page.html';

export function holidayMailer(): Promise<Uint8Array> {
  const fine = 6.5;
  return makePdf([
    [
      { text: 'Ring in the new year with one simple payment', x: 48, y: 712, size: 22, bold: true },
      { text: 'Combine high-interest credit cards into one fixed monthly payment.', x: 48, y: 676, size: 12 },
      { text: "You're pre-approved!", x: 48, y: 640, size: 16, bold: true },
      { text: 'Fixed rates from 8.99% to 35.99% APR.', x: 48, y: 612, size: 12 },
      { text: 'Check your rate online at clearpath.example/holiday.', x: 48, y: 594, size: 12 },
      { image: true, x: 420, y: 560, w: 140, h: 110 },
      { text: "Checking your rate uses a soft credit inquiry, which won't affect your credit score.", x: 48, y: 92, size: fine },
      { text: 'Prequalification is not an approval or offer of credit.', x: 48, y: 82, size: fine },
      { text: 'ClearPath Financial, 100 Example Plaza, Suite 400, Austin, TX 78701. NMLS #1234567.', x: 48, y: 72, size: fine },
    ],
    [{ image: true, x: 36, y: 36, w: 540, h: 720 }],
  ], 'Holiday mailer (sample)', 'ClearPath demo samples');
}
