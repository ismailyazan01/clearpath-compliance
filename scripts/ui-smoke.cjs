// Browser smoke test of the built review app (needs Playwright with Chromium installed).
//   npm run build && npm run test:ui [-- <url>]
// Drives the main flows as different people, checks the card layout, the live pipeline across two
// tabs, the probability model, the layout at narrow widths and the business clock late in the
// evening, and fails on any broken step or console error.
const { chromium } = require('playwright');
const path = require('node:path');

const URL = process.argv[2] ?? `file://${path.resolve(__dirname, '..', 'dist', 'index.html')}`;
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? '  ✓' : '  ✗'} ${what}`); if (!ok) failures++; };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (options = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, ...options });
    const p = await ctx.newPage();
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    return p;
  };
  const p = await open();
  const pickPerson = async (page, userId) => { await page.click('.picker-trigger'); await page.click(`.picker-row[data-user="${userId}"]`); };
  const as = async (userId, hash) => { await pickPerson(p, userId); if (hash) await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(150); };
  const status = () => p.$eval('.item-head .lozenge', (e) => e.textContent.toLowerCase());

  await p.goto(URL);
  await p.waitForSelector('h1');
  check(await p.isVisible('text=Pick a person to act as'), 'start page renders');
  check((await p.$$('.flow-step')).length === 6 && (await p.$$('.feature')).length === 12, 'it shows the path of an item and what is in the product');
  check(/^\d+$/.test((await p.textContent('.stats .stat .figure')).trim()), 'with live numbers from the demo data');
  await p.click('.feature:has-text("Past decisions")');
  await p.waitForSelector('h1:text-is("Past decisions")');
  check((await p.textContent('.picker-name')).trim() === 'Priya Shah', 'a feature card opens its screen as the person who uses it');
  await p.evaluate(() => { location.hash = '#/start'; });
  await p.waitForSelector('.start-hero');

  console.log('Requester submits with problems, fixes them from the pre-check');
  await as('u-jortiz', '#/new');
  await p.fill('input[placeholder^="e.g. Holiday"]', 'Spring debt consolidation carousel');
  await p.selectOption('label:has-text("Product") select', 'personal_loan');
  await p.selectOption('label:has-text("Offer type") select', 'prequalification');
  await p.selectOption('label:has-text("Channel") select', 'paid_social');
  await p.selectOption('label:has-text("Platform") select', 'Meta');
  await p.fill('input[type=url]', 'https://www.clearpath.example/spring');
  await p.fill('input[type=date]', '2027-06-15');
  await p.fill('textarea.copy-input', "Consolidate your debt this spring.\nRates as low as 8.99% APR.\nYou're pre-approved!\nCheck your rate online.");
  await p.waitForTimeout(300);
  const found = await p.$$eval('.finding.blocking .rule', (x) => x.map((e) => e.textContent));
  check(['PL-01', 'PQ-01', 'PQ-03'].every((id) => found.includes(id)), `pre-check finds PL-01, PQ-01, PQ-03 (${found.length} blocking)`);
  check(await p.isDisabled('button:has-text("Submit for review")'), 'submit is blocked until findings are fixed or explained');
  for (let i = 0; i < 4; i++) { const b = await p.$('button:has-text("Insert approved text")'); if (!b) break; await b.click(); await p.waitForTimeout(150); }
  const copy = await p.inputValue('textarea.copy-input');
  await p.fill('textarea.copy-input', copy.replace("You're pre-approved!\n", '').replace('Rates as low as 8.99% APR.\n', ''));
  await p.waitForTimeout(300);
  check((await p.$$('.finding.blocking')).length === 0, 'all blocking findings fixed before submitting');
  await p.click('button:has-text("Submit for review")');
  await p.waitForSelector('.item-head .lozenge');
  check((await status()).includes('in queue'), 'submitted item is in the queue');

  console.log('Items are columns: item on top, approval expiry at the bottom, scrolling sideways');
  await as('u-mchen', '#/items');
  const layout = await p.evaluate(() => {
    const row = document.querySelector('.cards');
    const cards = [...row.querySelectorAll('a.card')];
    const labels = (c) => [...c.querySelectorAll('.card-field .label')].map((l) => l.textContent);
    const visible = cards.filter((c) => c.getBoundingClientRect().right <= row.getBoundingClientRect().right);
    const tops = (name) => visible.map((c) => [...c.querySelectorAll('.card-field')].find((f) => f.querySelector('.label').textContent === name).getBoundingClientRect().top);
    return {
      n: cards.length, scrolls: row.scrollWidth > row.clientWidth,
      headFirst: cards.every((c) => c.firstElementChild.classList.contains('card-head')),
      lastLabels: [...new Set(cards.map((c) => labels(c).at(-1)))],
      expiryTops: [...new Set(tops('Approval expires').map(Math.round))],
      statusTops: [...new Set(tops('Status').map(Math.round))],
      side: cards.length > 1 && cards[1].getBoundingClientRect().left > cards[0].getBoundingClientRect().right - 1,
    };
  });
  check(layout.n > 5 && layout.side && layout.headFirst, `cards sit side by side with the item on top (${layout.n} cards)`);
  check(layout.lastLabels.length === 1 && layout.lastLabels[0] === 'Approval expires', `every card ends with Approval expires (${layout.lastLabels.join(', ')})`);
  check(layout.expiryTops.length === 1 && layout.statusTops.length === 1, 'the same field lines up across the cards in a row');
  check(layout.scrolls, 'the row scrolls left and right');
  const before = await p.$eval('.cards', (e) => e.scrollLeft);
  await p.click('.scroll-btn.next');
  await p.waitForTimeout(600);
  check(await p.$eval('.cards', (e) => e.scrollLeft) > before, 'the next button scrolls the row');

  console.log('Reviewer dismisses a blocking false positive; lead co-signs');
  await as('u-tbecker', '#/queue');
  await p.click('button:has-text("Everyone")');
  const lanes = await p.$$eval('.lane', (ls) => ls.map((l) => [...l.querySelectorAll('a.card')].map((c) => [...c.querySelectorAll('.card-field .label')].map((x) => x.textContent).join('|'))));
  check(lanes.length > 2 && new Set(lanes.flat()).size === 1, `the queue is swimlanes of cards that share their fields (${lanes.length} lanes)`);
  const spotDue = await p.$$eval('.lane', (ls) => ls.filter((l) => l.querySelector('.lane-head')?.textContent?.includes('Spot checks')).flatMap((l) => [...l.querySelectorAll('a.card')].map((c) => [...c.querySelectorAll('.card-field')].find((f) => f.querySelector('.label').textContent === 'Due').querySelector('.value').textContent.trim())));
  check(spotDue.length > 0 && spotDue.every((t) => t === '-'), `spot checks without a due date show a dash (${spotDue.join(', ')})`);
  await p.click('text=About-us page loan module');
  check(await p.waitForSelector('text=Approval is blocked until:', { timeout: 3000 }).then(() => true, () => false), 'approval blockers are listed under a lead-in');
  await p.click('.finding.blocking button:has-text("Dismiss")');
  await p.fill('.finding.blocking input[type=text]', '"10 years" is company history, not a loan term.');
  await p.click('.finding.blocking button:has-text("Dismiss")');
  const boxes = await p.$$('.checklist input[type=checkbox]');
  const widths = await p.$$eval('.checklist input[type=checkbox]', (x) => x.map((e) => e.getBoundingClientRect().width));
  check(widths.length > 0 && widths.every((w) => w === 16), `checklist boxes keep their size when the label wraps (${[...new Set(widths)].join(', ')} px)`);
  for (const cb of boxes) if (!(await cb.isChecked())) { await cb.click(); await p.waitForTimeout(50); }
  await p.click('button:has-text("Approve…")');
  await p.click('button:has-text("Approve and send for second approval")');
  await p.waitForTimeout(150);
  check((await status()).includes('awaiting second approval'), 'approval with a dismissed blocking finding waits for a second approver');
  const itemHash = await p.evaluate(() => location.hash);
  await as('u-mchen', itemHash);
  await p.click('button:has-text("Give second approval")');
  await p.waitForTimeout(150);
  check((await status()).includes('approved'), 'lead co-signs and the item is approved');
  check(await p.isVisible('text=co-signed by Maria Chen'), 'decision record shows both approvers');

  console.log('Comments on selected text');
  await as('u-pshah');
  const cid = await p.evaluate(() => JSON.parse(localStorage.getItem('clearpath-review-demo/v1')).items.find((i) => i.title === 'Check-your-rate retargeting video - Q1').id);
  await p.evaluate((id) => { location.hash = `#/item/${id}`; }, cid);
  await p.waitForSelector('.copy-wrap');
  check(await p.isVisible('.anchor-quote:has-text("Instant decision online.")'), 'a comment shows the ad text it is about');
  check((await p.$$('.copy mark.commented')).length > 0, 'the commented text is underlined in the ad');
  await p.hover('.activity-item:has(.anchor-quote)');
  check((await p.$$('.copy mark.comment-focus')).length > 0, 'hovering the comment highlights its text');
  await p.evaluate(() => {
    const box = document.querySelector('.copy');
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.textContent.indexOf('Check your rate online.');
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 'Check your rate online.'.length); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); break; }
    }
    document.querySelector('.copy-wrap').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await p.click('button.comment-on-selection');
  check(await p.isVisible('.anchor-quote.pending:has-text("Check your rate online.")'), 'selecting text and pressing Comment attaches it to the comment box');
  await p.fill('textarea[aria-label="Message"]', 'Keep this call to action exactly as approved.');
  await p.click('.activity button.primary:has-text("Send")');
  await p.waitForTimeout(500); // the app saves to this browser 200 ms after a change
  const saved = await p.evaluate((id) => JSON.parse(localStorage.getItem('clearpath-review-demo/v1')).items.find((i) => i.id === id).comments.at(-1), cid);
  check(saved?.anchor?.quote === 'Check your rate online.' && saved.text === 'Keep this call to action exactly as approved.', 'the comment is saved with the exact text it is about');
  check(await p.isVisible('.activity-item .anchor-quote:has-text("Check your rate online.")'), 'and shows in the conversation');

  console.log('Legal answers an escalation');
  await as('u-arivera', '#/queue');
  await p.click('a.card >> nth=0');
  await p.fill('label:has-text("Your answer") textarea', 'Release and substantiation are on file. Cleared.');
  await p.click('button:has-text("Cleared")');
  await p.waitForTimeout(150);
  check((await status()).includes('in review'), 'escalation answered; back in review');

  console.log('Template-only partner publishes an exact template match');
  await as('u-clane', '#/templates');
  await p.click('tr:has-text("Personal loan prequalification listing") button:has-text("Use this template")');
  await p.click('button:text-is("Submit")');
  await p.waitForTimeout(150);
  check((await status()).includes('approved'), 'exact template match approved immediately');

  console.log('Lead previews and publishes a rate change');
  await as('u-mchen', '#/rules');
  await p.click('.tabs button:has-text("Rate sheets")');
  const effective = await p.$$eval('main table tbody tr td:nth-child(2)', (x) => x.map((e) => e.textContent));
  check(effective.length > 0 && effective.every((t) => /\b20\d\d\b/.test(t)), `rate sheet dates show their year (${effective[0]})`);
  await p.click('button:has-text("Preview impact")');
  await p.waitForTimeout(300);
  const impact = await p.$eval('.impact', (e) => e.textContent);
  check(/\d+ approved items? \(\d+ live\)/.test(impact), `impact preview: ${impact.trim()}`);
  await p.click('button:has-text("Publish rate change")');
  await p.waitForTimeout(300);
  await as('u-mchen', '#/live');
  check(await p.isVisible('text=Update required'), 'live registry lists items to update');

  await as('u-mchen', '#/dashboard');
  check(await p.isVisible('text=Rule performance'), 'dashboard renders');
  check(await p.isVisible('.panel:has-text("Reviewer consistency") tr:has-text("Rosa Diaz") .lozenge:text-is("Accepts more")'), 'reviewer consistency flags the planted difference (Rosa Diaz accepts more judgment calls)');
  check((await p.$$('.panel:has-text("Reviewer consistency") .lozenge:text-matches("^(Accepts|Dismisses|Adds) (more|less|fewer)$")')).length === 1, 'and flags nobody else');
  await p.reload();
  await p.waitForSelector('h1');
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('clearpath-review-demo/v1')).rateChanges.length === 1), 'state persists across reloads');

  console.log('Live pipeline, updated from another tab');
  await as('u-mchen', '#/pipeline');
  await p.waitForSelector('button.stage');
  const count = (name) => p.$eval(`button.stage:has(.name:text-is("${name}")) .n`, (e) => Number(e.textContent));
  const queued = await count('In queue');
  await p.click('button.stage:has(.name:text-is("In review"))');
  const odds = await p.$$eval('.odds .chip b', (x) => x.map((e) => (/under 1/.test(e.textContent) ? 0.5 : Number(e.textContent.replace(/\D/g, '')))));
  const total = odds.reduce((a, b) => a + b, 0);
  check(odds.length >= 3 && total >= 97 && total <= 103, `a stage shows the chance of each next move, summing to about 100% (${odds.join(' + ')})`);
  check(/P\(ends approved \| In review\) = \d+%/.test(await p.textContent('.odds')), 'and the chance an item there ends approved');
  const other = await p.context().newPage();
  other.on('dialog', (d) => d.accept());
  other.on('pageerror', (e) => errors.push(e.message));
  await other.goto(URL);
  await pickPerson(other, 'u-jortiz');
  await other.evaluate(() => { location.hash = '#/mine'; });
  await other.click('section:has(.section-head h2:has-text("In review")) a.card:has(.lozenge:text-is("In queue")) >> nth=0');
  await other.click('button:has-text("Withdraw")');
  await p.waitForTimeout(1200);
  check(await count('In queue') === queued - 1, `withdrawing in another tab moves the item out of the queue live (${queued} to ${await count('In queue')})`);
  check(await p.isVisible('.feed li.fresh'), 'the move shows up in the feed as new');
  await other.close();

  console.log('Probability model');
  await p.click('a:has-text("Probability model") >> nth=-1');
  await p.waitForSelector('text=Checking the model');
  const rows = () => p.$$eval('table.matrix:not(.plain) tbody tr', (x) => x.length);
  check(await rows() === 7, 'the stage model has seven open states');
  check(/^\d+%$/.test((await p.textContent('.stat .figure')).trim()), 'it estimates the chance a new item ends approved');
  check(await p.isVisible('.check-card:has-text("Formula against simulation") .lozenge:text-is("Agrees")'), 'the formula agrees with a simulation');
  await p.click('.seg button:has-text("By stage and round")');
  await p.waitForTimeout(300);
  check(await rows() === 11, 'the round model splits four stages into first and later rounds');

  console.log('Past decisions imported from the Excel era');
  await as('u-mchen', '#/history');
  await p.waitForSelector('.history-summary, .note:has-text("No history imported yet")', { timeout: 15000 });
  if (URL.startsWith('file:')) {
    // Opened from a file, the browser won't fetch the demo history: the lead imports it by hand.
    check(await p.isVisible('text=No history imported yet'), 'opened from a file, the history starts empty');
    await p.setInputFiles('input[aria-label="History file"]', path.resolve(__dirname, '..', 'dist', 'demo-history.json'));
    await p.waitForSelector('text=Imported 2,434 past decisions', { timeout: 15000 });
    check(true, 'a compliance lead imports a history file');
  } else check(await p.isVisible('.history-summary'), 'served over the web, the demo history loads by itself');
  check(/2,434 past decisions in the history/.test(await p.textContent('.history-summary')), 'the library holds every decided and withdrawn row');
  await p.fill('input[aria-label="Search past decisions"]', 'lowest');
  await p.waitForTimeout(400);
  const summary = await p.textContent('.history-summary');
  check(/[\d,]+ past decisions match: [\d,]+ approved, [\d,]+ rejected/.test(summary), `a search shows how matching items were decided (${summary.trim()})`);
  check((await p.$$('.history-snippet mark')).length > 0, 'and highlights the matching words');
  check(/[?&]q=lowest/.test(await p.evaluate(() => location.hash)), 'the search is kept in the link');
  const first = (await p.textContent('table tbody tr td a.mono')).trim();
  await p.click('table tbody tr td a.mono >> nth=0');
  await p.waitForSelector('text=Imported from the Excel tracker');
  check((await p.textContent('.item-id')).trim() === first, `a past decision opens with its ad text and details (${first})`);
  check(await p.isVisible('text=Where it came from'), 'and says which file and row it came from');
  await as('u-mchen', '#/dashboard');
  check(await p.isVisible('.note a:has-text("past decisions")'), 'the dashboard says where its Excel-era figures come from');
  await as('u-pshah', '#/queue');
  const items = await p.$$eval('a[href^="#/item/"]', (x) => [...new Set(x.map((a) => a.getAttribute('href')))].slice(0, 12));
  let linked = '';
  for (const h of items) {
    await p.evaluate((x) => { location.hash = x; }, h);
    await p.waitForSelector('.item-head');
    await p.waitForTimeout(150);
    const a = await p.$('a[href*="#/history?"]');
    if (a) { linked = `${h}: ${(await a.evaluate((e) => e.parentElement.textContent)).trim()}`; await a.click(); break; }
  }
  check(!!linked, `a finding links to past decisions on the same point (${linked || 'none found'})`);
  if (linked) {
    await p.waitForSelector('.history-summary');
    check(/past decisions? match/.test(await p.textContent('.history-summary')), 'and the link opens the library already filtered');
  }
  await as('u-jortiz', '#/history');
  check(await p.isVisible('text=Past decisions are open to compliance and legal'), 'requesters cannot browse past decisions');

  console.log('Reading creative files: a PDF and a web page');
  // pdf.js and the samples load only over the web: opened from a file, serve dist/ for this part.
  let server;
  let WEB = URL;
  if (URL.startsWith('file:')) {
    const http = require('node:http');
    const fs = require('node:fs');
    const root = path.resolve(__dirname, '..', 'dist');
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.pdf': 'application/pdf' };
    server = http.createServer((req, res) => {
      const f = path.join(root, decodeURIComponent(new globalThis.URL(req.url, 'http://x').pathname));
      if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    WEB = `http://127.0.0.1:${server.address().port}/index.html`;
  }
  const w = await open();
  await w.goto(WEB);
  await pickPerson(w, 'u-jortiz');
  await w.evaluate(() => { location.hash = '#/new'; });
  await w.fill('input[placeholder^="e.g. Holiday"]', 'Holiday mailer');
  await w.selectOption('label:has-text("Product") select', 'personal_loan');
  await w.selectOption('label:has-text("Offer type") select', 'prequalification');
  await w.selectOption('label:has-text("Channel") select', 'direct_mail');
  await w.fill('input[type=date]', '2027-06-15');
  await w.click('button:has-text("holiday mailer (PDF)")');
  await w.waitForSelector('.creative-file[data-file="holiday-mailer.pdf"]', { timeout: 20000 });
  await w.waitForTimeout(400);
  const read = await w.inputValue('textarea.copy-input');
  check(read.startsWith('Ring in the new year') && read.includes("You're pre-approved!"), 'the PDF\'s text is read into the ad text');
  check(/Read with pdf\.js [\d.]+: 2 pages/.test(await w.textContent('.creative-file')), 'and the file says which reader read it');
  check(await w.isVisible('.finding.blocking:has(.rule:text-is("PQ-01"))'), 'the pre-check reads the text from the file (PQ-01 on "pre-approved")');
  check(await w.isVisible('.finding.needs_human:has-text("Part of holiday-mailer.pdf wasn\'t read")'), 'a scanned page with no text layer goes to a person');
  await w.fill('textarea.copy-input', read.replace("You're pre-approved!\n", ''));
  await w.waitForTimeout(400);
  check(await w.isVisible('.finding.blocking:has-text("In holiday-mailer.pdf")'), 'deleting a claim from the text, not the file, leaves a finding on the file');
  check(/changed it in 1 place/.test(await w.textContent('.creative-file')), 'and the change from the text as read is counted');
  await w.click('button:has-text("I think this is wrong")');
  await w.fill('textarea[aria-label="Explanation for PQ-01"]', 'The printer has the corrected file; this line is gone.');
  await w.click('button:has-text("Submit for review")');
  await w.waitForSelector('.item-head .lozenge');
  const mailerId = (await w.textContent('.item-id')).trim();
  await pickPerson(w, 'u-mchen');
  await w.evaluate((i) => { location.hash = `#/item/${i}`; }, mailerId);
  await w.waitForSelector('.creative-file.source');
  check(/The requester changed it in 1 place/.test(await w.textContent('.creative-file.source')), 'the reviewer sees the ad text was read from the file and changed');
  check((await w.textContent('.creative-file.source del')).includes("You're pre-approved!"), 'with the deleted claim shown');
  check(await w.isVisible('.finding .file-tag:text-is("In holiday-mailer.pdf")'), 'and findings on the file itself are marked as such');
  await w.click('.creative-file.source button:has-text("Show the text as read")');
  check((await w.$$eval('.lines-table tbody tr', (x) => x.map((r) => r.children[1].textContent))).includes('6.5 pt'), 'the text as read shows each line\'s size, so fine print can be checked');
  await pickPerson(w, 'u-lbrooks');
  await w.evaluate(() => { location.hash = '#/new'; });
  await w.click('button:has-text("landing page (web page)")');
  await w.waitForSelector('.creative-file[data-file="landing-page.html"]', { timeout: 20000 });
  await w.waitForTimeout(300);
  check((await w.inputValue('textarea.copy-input')).startsWith('Debt consolidation loans | ClearPath Financial'), 'a saved web page is read too, title first');
  check(await w.isVisible('.creative-file .note:has-text("Approval is guaranteed")'), 'and a hidden passage is shown for a person, not read as visible text');
  const seeded = await w.evaluate(() => JSON.parse(localStorage.getItem('clearpath-review-demo/v1')).items.find((i) => i.title === 'Holiday mailer - January drop')?.id);
  await pickPerson(w, 'u-pshah');
  await w.evaluate((i) => { location.hash = `#/item/${i}`; }, seeded);
  await w.waitForSelector('.creative-file.source');
  check(await w.isVisible('.finding .file-tag'), `the demo data includes an item read from a PDF (${seeded})`);
  await w.context().close();
  if (server) server.close();

  console.log('Layout at narrow widths');
  await as('u-mchen', '#/queue');
  await p.click('button:has-text("Everyone")');
  for (const width of [1100, 900, 700, 390]) {
    await p.setViewportSize({ width, height: 900 });
    await p.waitForTimeout(150);
    const fit = await p.evaluate(() => {
      const side = document.querySelector('#sidebar').getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        sidebar: side.right > 0 && side.left >= 0,
        menu: getComputedStyle(document.querySelector('.menu-button')).display !== 'none',
        who: document.querySelector('.picker-name').textContent,
      };
    });
    check(!fit.overflow, `at ${width}px nothing scrolls sideways`);
    if (width > 900) check(fit.sidebar && !fit.menu, `at ${width}px the sidebar is open`);
    else {
      check(!fit.sidebar && fit.menu, `at ${width}px the sidebar folds into a menu`);
      await p.click('.menu-button');
      await p.waitForTimeout(300);
      const links = await p.$$eval('#sidebar .nav-link', (x) => x.filter((a) => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; }).length);
      check(links >= 6, `the menu opens with every link in view (${links})`);
      await p.click('#sidebar .nav-link:has-text("Queue")');
      await p.waitForTimeout(300);
      check(await p.evaluate(() => document.querySelector('#sidebar').getBoundingClientRect().right <= 0), 'choosing a link closes the menu');
    }
    if (width === 390) check(fit.who === 'Maria Chen', `"Acting as" shows the person's name in full (${fit.who})`);
  }

  console.log('Business clock late in the evening');
  // 9:12 PM in Los Angeles on Dec 19 is 11:12 PM in Austin, and already Dec 20 in UTC.
  const late = await open({ timezoneId: 'America/Los_Angeles' });
  await late.clock.setFixedTime(new Date('2026-12-20T05:12:00Z'));
  await late.goto(URL);
  await pickPerson(late, 'u-jortiz');
  await late.evaluate(() => { location.hash = '#/new'; });
  await late.waitForSelector('text=Rules as of');
  const asOf = await late.textContent('text=Rules as of');
  check(asOf.trim() === 'Rules as of Dec 19', `"today" is the company's date, not UTC (${asOf.trim()})`);

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
  console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
