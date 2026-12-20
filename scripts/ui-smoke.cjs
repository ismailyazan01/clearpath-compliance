// Browser smoke test of the built review app (needs Playwright with Chromium installed).
//   npm run build && npm run test:ui [-- <url>]
// Drives the main flows as different people and fails on any broken step or console error.
const { chromium } = require('playwright');
const path = require('node:path');

const URL = process.argv[2] ?? `file://${path.resolve(__dirname, '..', 'dist', 'index.html')}`;
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? '  ✓' : '  ✗'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 1400, height: 950 } });
  const errors = [];
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const as = async (userId, hash) => { await p.click('.picker-trigger'); await p.click(`.picker-row[data-user="${userId}"]`); if (hash) await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(150); };
  const pill = () => p.$eval('.page-head .pill', (e) => e.textContent);

  await p.goto(URL);
  await p.waitForSelector('h1');
  check(await p.isVisible('text=Pick a person to act as'), 'start page renders');

  console.log('Requester submits with problems, fixes them from the pre-check');
  await as('u-jortiz', '#/new');
  await p.fill('input[placeholder^="e.g. Holiday"]', 'Spring debt consolidation carousel');
  await p.selectOption('label:has-text("Product") select', 'personal_loan');
  await p.selectOption('label:has-text("Offer type") select', 'prequalification');
  await p.selectOption('label:has-text("Channel") select', 'paid_social');
  await p.selectOption('label:has-text("Platform") select', 'Meta');
  await p.fill('input[type=url]', 'https://www.clearpath.example/spring');
  await p.fill('input[type=date]', '2027-06-15');
  await p.fill('textarea.copy', "Consolidate your debt this spring.\nRates as low as 8.99% APR.\nYou're pre-approved!\nCheck your rate online.");
  await p.waitForTimeout(300);
  const found = await p.$$eval('.finding.blocking .ttl', (x) => x.map((e) => e.textContent));
  check(found.some((t) => t.startsWith('PL-01')) && found.some((t) => t.startsWith('PQ-01')) && found.some((t) => t.startsWith('PQ-03')), `pre-check finds PL-01, PQ-01, PQ-03 (${found.length} blocking)`);
  check(await p.isDisabled('button:has-text("Submit for review")'), 'submit is blocked until findings are fixed or explained');
  for (let i = 0; i < 4; i++) { const b = await p.$('button:has-text("Insert approved text")'); if (!b) break; await b.click(); await p.waitForTimeout(150); }
  const copy = await p.inputValue('textarea.copy');
  await p.fill('textarea.copy', copy.replace("You're pre-approved!\n", '').replace('Rates as low as 8.99% APR.\n', ''));
  await p.waitForTimeout(300);
  check((await p.$$('.finding.blocking')).length === 0, 'all blocking findings fixed before submitting');
  await p.click('button:has-text("Submit for review")');
  await p.waitForSelector('text=Requested by');
  check((await pill()).includes('In queue'), 'submitted item is in the queue');

  console.log('Reviewer dismisses a blocking false positive; lead co-signs');
  await as('u-tbecker', '#/queue');
  await p.click('button:has-text("Everyone")');
  await p.click('text=About-us page loan module');
  await p.click('.finding.blocking button:has-text("Dismiss")');
  await p.fill('.finding.blocking input[type=text]', '"10 years" is company history, not a loan term.');
  await p.click('.finding.blocking button:has-text("Dismiss")');
  for (const cb of await p.$$('label.check input[type=checkbox]')) if (!(await cb.isChecked())) { await cb.click(); await p.waitForTimeout(50); }
  await p.click('button:has-text("Approve…")');
  await p.click('button:has-text("Approve and send for second approval")');
  await p.waitForTimeout(150);
  check((await pill()).includes('Awaiting second approval'), 'approval with a dismissed blocking finding waits for a second approver');
  const itemHash = await p.evaluate(() => location.hash);
  await as('u-mchen', itemHash);
  await p.click('button:has-text("Give second approval")');
  await p.waitForTimeout(150);
  check((await pill()).includes('Approved'), 'lead co-signs and the item is approved');
  check(await p.isVisible('text=co-signed by Maria Chen'), 'decision record shows both approvers');

  console.log('Legal answers an escalation');
  await as('u-arivera', '#/queue');
  await p.click('table.t tbody tr >> nth=0');
  await p.fill('textarea[placeholder^="Your answer"]', 'Release and substantiation are on file. Cleared.');
  await p.click('button:has-text("Cleared")');
  await p.waitForTimeout(150);
  check((await pill()).includes('In review'), 'escalation answered; back in review');

  console.log('Template-only partner publishes an exact template match');
  await as('u-clane', '#/templates');
  await p.click('.card:has-text("Personal loan prequalification listing") button:has-text("Use this template")');
  await p.click('button:has-text("Submit")');
  await p.waitForTimeout(150);
  check((await pill()).includes('Approved'), 'exact template match approved immediately');

  console.log('Lead previews and publishes a rate change');
  await as('u-mchen', '#/rules');
  await p.click('.tabs button:has-text("Rate sheets")');
  await p.click('button:has-text("Preview impact")');
  await p.waitForTimeout(300);
  const impact = await p.$eval('.notice', (e) => e.textContent);
  check(/\d+ approved items? \(\d+ live\)/.test(impact), `impact preview: ${impact.trim()}`);
  await p.click('button:has-text("Publish rate change")');
  await p.waitForTimeout(300);
  await as('u-mchen', '#/live');
  check(await p.isVisible('text=Update required'), 'live registry lists items to update');

  await as('u-mchen', '#/dashboard');
  check(await p.isVisible('text=Rule performance'), 'dashboard renders');
  await p.reload();
  await p.waitForSelector('h1');
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('clearpath-review-demo/v1')).rateChanges.length === 1), 'state persists across reloads');
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
  console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
