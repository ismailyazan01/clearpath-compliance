# ClearPath compliance

ClearPath Financial is a fictional national consumer lender. It markets personal loans, credit
cards and mortgage prequalification online, through its own channels and through affiliate
partners. Its compliance marketing team reviews that marketing in an Excel tracker and email
threads, and that process is holding back growth.

This repository has two parts:

1. **ClearPath Review** (`web/`, `src/review/`): the product. A review workspace that replaces
   the tracker and the inbox, built to raise the team's throughput. This README covers it.
2. **Historical consistency audit** (`src/cli.ts` and friends): a counsel-directed command-line
   audit of past Excel-era decisions, run before anything is automated. See
   [docs/AUDIT.md](docs/AUDIT.md).

Both use the same deterministic rules engine and the same rules-as-data files in
`reference/default/`.

> **Live demo: https://ismailyazan01.github.io/clearpath-compliance/**
> (built and deployed by `.github/workflows/deploy.yml` on every push to `main`). It runs
> entirely in the browser on synthetic data. Pick a person on the start page and click through.

---

## Contents

- [What it does](#what-it-does)
- [How it raises throughput](#how-it-raises-throughput)
- [A five-minute tour](#a-five-minute-tour)
- [Design principles](#design-principles)
- [The review policy, as enforced](#the-review-policy-as-enforced)
- [Assumptions](#assumptions)
- [Demo vs production](#demo-vs-production)
- [Limitations](#limitations)
- [Running it](#running-it)
- [Code layout](#code-layout)

---

## What it does

| Today (Excel and email) | ClearPath Review |
|---|---|
| Someone retypes the PDF into the email, and the PDF says something else | **Text read from the file.** Attach a PDF or a saved web page and its text becomes the ad text, read deterministically (pdf.js for PDFs, the browser's own parser for pages; no OCR, no AI). The file's own text is checked too, so a claim deleted from the text but still in the PDF is caught. Any change the requester makes to the text as read is shown to the reviewer. What can't be read (a scanned page, a hidden passage) goes to a person. |
| A submission email missing the product, platform, landing page or launch date | **Structured intake.** Required fields depend on the channel, and the item can't be submitted without them. |
| The reviewer finds the missing APR range, again | **Pre-check as you type.** Requesters see blocking findings with the exact quote, the rule and citation, how to fix it, and approved wording they can insert with one click. |
| Every round reread from the top | **Version diff.** A word-level diff shows what changed. Dismissed findings carry over only where the quoted text is unchanged. |
| Priority goes to whoever pushes hardest | **Lanes and SLAs.** Each item goes to a lane by risk and is auto-assigned by product skill and current load. The queue is ordered by SLA due date, and requesters are warned when a launch date is at risk. |
| Feedback scattered across threads | **One conversation per item.** It holds the conversation, internal notes, structured findings and the full history. Select words in the ad to comment on exactly that text. |
| "Where is my ad?" | **Live status for every requester and partner:** who has it and when the decision is due. |
| Legal escalations disappear | **Tracked escalations.** Each escalation has a question, a due date and a recorded answer, and approval is blocked until legal answers. |
| Conditions buried in email | **Decision records.** Conditions, expiry, approver, second approver, rules version and content hash are stored on the approval. |
| A rate change takes two days of "is this still running?" | **Rate-change impact.** Before new terms are published, the tool lists every approved item and template whose text will no longer match. Their requesters are told to update before the effective date. |
| An audit takes a week in Outlook | **One-click evidence pack** per item, plus a tracker export in the old spreadsheet's columns. |
| Affiliate volume with the least structure | **Partner portal and templates.** Partners see only their own items. The long tail uses approved templates: an exact match is approved instantly and 10% are spot-checked. |
| No data on what slows the team down | **Dashboard.** Throughput, time to decision, rounds, first-round approval, SLA, backlog, workload, partner quality, how often each rule is dismissed, and whether any reviewer decides notably differently from the rest of the team. |
| "Didn't we approve something like this last year?" | **Past decisions.** The Excel tracker and review emails are imported with the audit's importer: every past decision with its ad text, the reasons reviewers gave (with the quote) and their emails, searchable by wording, product, channel, reason and outcome. Each finding on a new item links to past decisions on the same point. The dashboard's Excel-era figures are computed from the same records. |
| Nobody can see where work piles up | **Live pipeline.** Every stage with its count, and the moves between them, replayed from the audit log and updated as people act. A probability model gives the chance of each next move, where items end up and how long it takes, with intervals. |

---

## How it raises throughput

Reviewer time per approved item is roughly **minutes per review × rounds + overhead**. The
product works on all three:

- **Overhead around the review.** Structured intake, auto-assignment, an SLA-ordered queue,
  in-item conversation and visible status replace chasing details, triage by inbox, tracker
  upkeep and "where is it?" emails.
- **Minutes per review.** Findings arrive pre-filled with quoted evidence and citations. Lanes
  match effort to risk. Diffs and carried-over dismissals mean later rounds only cover what
  changed.
- **Rounds.** Requesters fix routine problems before compliance sees the item. Approved wording
  is one click away. Templates remove review entirely for exact copies of approved content.

The dashboard measures each lever:

- issues fixed before submitting, compared with blocking findings that still reached compliance;
- rounds per item and first-round approval rate;
- median business days to decision and rounds decided within SLA;
- backlog by age and reviewer workload;
- rule dismissal rates (below).

**The demo's numbers are simulated.** About nine weeks of synthetic requesters and reviewers
are run through the real workflow. They show what is measured, not results. The "Excel era"
figures are computed from the imported history (*Past decisions*), here the audit's synthetic
historical tracker, and come out about the same as the simulated in-tool figures. That is a
property of the two synthetic datasets, not a finding. The dashboard says so on screen. Importing
the real tracker and emails (`npm run history`, below) replaces them with real before-numbers. [docs/PILOT.md](docs/PILOT.md) describes how to get
real numbers: an 8-week pilot on one product line, with targets, quality guardrails and a
go / no-go decision set in advance.

---

## A five-minute tour

The start page lets you act as any of the demo people. "Acting as" in the header switches at any
time.

1. **Jessica Ortiz (paid social marketer).** Open *New submission* and choose personal loan,
   prequalification, paid social. The pre-check lists the missing details as you go. Paste:

   > Rates as low as 8.99% APR. You're pre-approved!

   The pre-check finds:
   - no full APR range (PL-01);
   - approval language on a prequalification offer (PQ-01);
   - the missing "not an offer of credit" disclosure (PQ-03).

   Use *Insert approved text*, delete the two bad lines, and *Submit for review* unlocks. Under
   *My items* she has an item waiting for her fixes: revise it and see the diff.

   Start another submission (personal loan, prequalification, direct mail) and attach the sample
   *holiday mailer (PDF)*. Its text becomes the ad text, and the pre-check flags "You're
   pre-approved!". Delete that line from the text: the finding moves to the file, because the
   mailer itself still says it. Page 2 is a scanned reply card with no text layer, so a person has
   to read it. The sample *landing page* shows a web page read the same way, with a hidden "approval
   is guaranteed" passage set aside for a person.
2. **Priya Shah (reviewer).** Open the *Queue*. Lanes, due dates and finding counts are visible
   up front.
   - Open a **Needs attention** item. The requester explained a blocking finding: "10 years" in
     "Trusted by borrowers for 10 years" tripped the trigger-terms rule, a real false positive of
     the pattern. Dismiss it with a reason and a note, tick the human checklist, and approve. It
     waits for a lead's second approval.
   - Open **Rate check reminder email #4** for a v2 diff, with the earlier dismissal carried over.
   - Open **Holiday mailer - January drop**: the ad text was read from a PDF. The file panel shows
     what the requester changed from the text as read, and every line with its type size. The
     finding marked *In holiday-mailer.pdf* is on the file itself.
   - Under a finding, follow the *past decisions* link: the library opens filtered to past items
     where reviewers gave the same reason, or used the same wording, with how they were decided.
     *Past decisions* in the sidebar searches all 2,434 Excel-era decisions; try `"lowest rate"`.
3. **Maria Chen (compliance lead).**
   - Co-sign the approval.
   - Open the *Pipeline*.
     Each stage shows its count, and each line is sized by the moves between two stages, with dots that run as people act, in this tab or another.
     Select a stage to list its items with the chance of each next move, or press *Replay* to watch the period play back.
   - Open *Probability model*.
     It is a Markov chain over the stages, fitted to the audit log with Bayesian intervals.
     Its own check shows that resubmissions behave differently from first submissions, so a second version also tracks the review round.
   - Open the *Dashboard*. *Rule performance* flags PL-02 as "review this rule" because reviewers
     dismiss it most of the time. *Missed by automation* shows a phrasing the rules don't catch
     ("Your loan is a sure thing"), which reviewers had to add by hand. *Reviewer consistency*
     shows Rosa Diaz accepting judgment-call wording far more often than the rest of the team, a
     difference planted in the demo data, while everyone else is in line.
   - Under *Rules → Rate sheets*, preview a personal-loan rate change: about a hundred approved
     items and one template quote the old range. Publish it, then open the *Live registry*.
4. **Alex Rivera (legal).** Answer the open escalation.
5. **Chris Lane (template-only partner).** Use an approved template: it is approved immediately.
   Back as a reviewer, a template approval waits in the spot-check lane.

*Reset demo data* in the top strip regenerates the simulated history.

---

## Design principles

These follow the constraints set before building.

- **Deterministic checks; no AI in the decision path.**
  - Every finding comes from a rule in the versioned checklist and quotes the exact text it
    matched. The same input always gives the same result.
  - Every pre-check and approval records the rules version and its hash.
- **No data leaves.**
  - No cloud model, and no model in any decision.
    The pipeline's probability model only describes how items have moved.
    Nothing in the workflow reads it, and it isn't shown on an item someone is deciding.
  - In the demo everything runs in the browser. In production it runs inside ClearPath's own
    infrastructure.
- **Nothing approves an item but a person.**
  - The pre-check can only add findings. A clean pre-check means "no automated findings", never
    "compliant", and the item still gets a full human review (the fast lane).
  - The one exception is an exact match to a template that a named person approved, re-checked
    under today's rules. A random 10% are spot-checked, and templates go out of date when rates
    change.
- **Missing information never passes.** A rule that can't be evaluated becomes "needs a person".
- **Blocking vs advisory, measured, to avoid alert fatigue.**
  - Only hard checklist rules block.
  - Judgment calls (superlatives, urgency, "debt-free", testimonials and similar) are advisory.
    They are capped on screen, and each one shows how the team decided similar wording before.
  - Every dismissal takes a reason code. The dashboard tracks each rule's dismissal rate, with a
    confidence interval, and flags rules that need narrowing. That is how false positives get
    fixed instead of tolerated.
- **Every reviewer action is a label.**
  - Confirmations, dismissals with reasons, and findings reviewers add by hand build the dataset
    the Excel process never had.
  - Added findings feed a suggested-rules list. The tool only proposes: changing a rule is a
    lead's decision, made in the reviewed rules files and back-tested before it goes live (the
    historical audit can replay past decisions against a changed rule).

---

## The review policy, as enforced

The policy lives in `src/review/workflow.ts` and is covered by tests.

- **Submitting** requires complete intake. Every blocking finding must be fixed or explained in
  at least 10 characters.
- **Approving** is impossible while any of these is true:
  - a blocking or needs-a-person finding is undecided, or a blocking finding is confirmed;
  - the reviewer has added a finding;
  - a human checklist item is unticked;
  - an escalation is open, or legal did not clear the current version.
- **Dismissing a blocking finding** requires a reason and a note. The approval then needs a
  second approver: a lead other than the first approver. This is the pattern the historical
  audit flags: approvals despite a hard-rule failure.
- **An approval attaches to a version.** It records the version's content hash (text plus file
  fingerprints), the rules version and an expiry (6 months by default). Conditions are stored on
  the record.
- **Templates.** Template copy can't be edited. Fields can't carry rates, amounts or line
  breaks. Out-of-date templates can't be used.
- **Who sees what.** Partners see only their own items. Affiliate managers see their partners'
  items. Internal notes are hidden from requesters. Only legal answers escalations, and only
  leads publish rate changes or change settings.

---

## Assumptions

- **The rules are illustrative.** The checklist, rate sheets and disclosures are written for a
  fictional company from the general shape of the regulations: Reg Z, UDAAP, the Fair Housing
  Act, TCPA, CAN-SPAM and the FTC Endorsement Guides. They are not legal advice. Compliance would
  replace them with ClearPath's own.
- **Team and volume.** Three reviewers and two leads; about 4-8 submissions a day in the demo.
  The design assumes hundreds to a few thousand items a month in production.
- **SLA and expiry.** 3 business days per review round (holidays not modeled); approvals valid
  for 6 months. Both are configurable.
- **One business clock.** "Today", SLA due dates and the rules in effect are counted in the company's time zone, America/Chicago for the Austin office.
  Times are shown on that clock too, so a reviewer working late on the West Coast sees the same date as the team.
  A compliance lead can change the zone in *Rules → Settings*.
- **Affiliate tiers.**
  - Tier 1 submits directly.
  - Tier 2 submits through its affiliate manager.
  - Tier 3 may only publish exact copies of approved templates.
- **Text first.** The checked text is the ad text: everything the consumer sees or hears. For a
  PDF or a saved web page it is read from the file, and the requester corrects anything the reader
  got wrong; for other files (images, video, design files) the requester enters it. Every file is
  fingerprinted, the approval attaches to it, and a human checklist item confirms the file matches
  the text.
- **Prequalification.** Mortgage marketing is prequalification only. Personal loans and cards
  can be either a product offer or prequalification.

## Demo vs production

| | Demo (this repository) | Production |
|---|---|---|
| Hosting | One static HTML file (GitHub Pages) | Inside ClearPath's network |
| Data | Synthetic, in the browser's local storage | Database (e.g. Postgres) with an append-only audit table and retention |
| Identity | "Acting as" picker | SSO with roles. Partners get scoped portal accounts. |
| Checks | Run in the browser | The same `src/review` code also runs server-side at submit, so a modified client can't bypass a rule |
| Files | Fingerprinted and read in the browser; the text read is kept, the file isn't | Stored by content hash in object storage |
| Text from PDFs and web pages | Read in the browser: pdf.js for the PDF text layer, the browser's HTML parser for saved pages. The requester's browser does the reading, so a modified client could send other text. | The same readers run on the server on the stored file, so the text checked is the file's. Landing pages are fetched by URL and rendered headless, so text hidden by stylesheets is known too. |
| Text from images, video, design files | Requester enters the text | Not built. Next: OCR with confidence scores (low confidence to a person), design-file text layers, video frames and a speech-to-text draft, each compared with the entered text. No LLM in the extraction path. |
| Notifications | In-app | Plus email or chat, and reminders for expiries and SLAs |
| Past decisions | The demo's synthetic tracker, loaded automatically; records kept in this browser (IndexedDB) | `npm run history` on the real tracker and email export, imported by a lead into a database table, with the source files' SHA-256 kept |
| Rules editing | Rate sheets and settings in the UI; other rules as reviewed JSON | The same, with lead approval and a back-test before a rule change goes live |

## Limitations

- **Pattern-based checks miss rephrasings.** The demo shows this deliberately: "Your loan is a
  sure thing" passes every rule, and only a reviewer catches it. The missed-by-automation list
  exists to close those gaps over time. The checks also raise false positives, like "10 years"
  as a loan term. The dismissal-rate panel exists to find and fix them.
- **Not checked automatically:** layout, font size and placement, imagery, landing-page
  consistency and fair-lending targeting. They are human checklist items. For a PDF the reviewer
  sees each line's type size, but nothing judges it.
- **What the file readers can't see.** Text inside images, scanned pages, video and audio aren't
  read (a page with no text layer goes to a person). A saved web page is read from its markup, not
  rendered: text its stylesheets hide or shrink is read as ordinary text, and text a script adds
  after loading is missing (a page that is mostly script goes to a person). The browser can't fetch
  a landing page from another site, so the requester attaches it saved (Save as, "Web page,
  complete"). Reading order in a PDF follows how the file was written, which is nearly always the
  visual order; multi-column layouts can come out interleaved, and the requester corrects them.
  PDFs are read when the app is served over the web (the live site), not opened from disk.
- **Updates go back into review.** An update to an approved item takes it back into review. The
  earlier approval stays in its decision record, but the item leaves the live registry until the
  update is decided.
- **Past decisions are shown as recorded.** They are not re-checked against the rules, and they
  are not in the live registry, so an Excel-era approval isn't tracked for expiry or rate changes
  until it is resubmitted. Finding past approvals that broke a rule is the counsel-directed audit's
  job, and its results are privileged, so none of them appear in the app. Email feedback is only as
  complete as the linking: emails with no tracker ID in the subject, body or reply chain need the
  manual links file.
- **The demo has no authentication.** It stores data per browser, up to about 1.5 MB of local
  storage.
- **Dependency advisories.** `npm audit` reports advisories in `exceljs`'s dependencies. That
  library is used only by the audit CLI, not by the web app. See [docs/AUDIT.md](docs/AUDIT.md).

---

## Running it

Requires Node 20 or later.

```bash
npm install
npm run dev          # review app at http://localhost:5173
npm run build        # dist/index.html (one self-contained file, ~600 KB), the demo history, pdf.js and the sample files
npm test             # 146 tests: review workflow, pre-check, seed, exports, pipeline, probability model, history import, file readers, and the audit
npm run typecheck    # strict TypeScript for the engine, the audit and the web app
npm run test:ui      # browser smoke test of dist/ (needs Playwright with Chromium)
```

`npm run build` first runs `scripts/bundle-reference.ts`, which validates the reference data and
bundles it for the browser. The tracker export (*Audit log → Export tracker*) uses the Excel
tracker's columns, and a test checks that the historical audit's importer reads it back
correctly.

**Importing real history.** The audit's importer reads the Excel tracker (xlsx or csv, any number
of files), the review emails (.eml), ad-copy files and a manual email-links file, and
writes one history file:

```bash
npm run history -- --tracker tracker-2025.xlsx --tracker tracker-2026.xlsx \
  --emails review-emails/ --copy copy/ --links manual-links.csv \
  --as-of 2026-12-01 --label "Compliance tracker 2025-2026" --out history.json \
  --issues data-issues.csv
```

It prints how many rows it used and how many open rows it left out, and lists the data problems
it found (unrecognized statuses, dates it couldn't read, emails with no tracker ID), all of them
in the `--issues` CSV. A compliance lead then imports
the file under *Past decisions → Import history*. The file is past decisions as recorded:
statuses, dates, ad text, reasons and emails, with no rule checks or audit findings in it.

Deployment: pushing to `main` runs typecheck, tests and the build, then publishes `dist/` to
GitHub Pages (enable Pages with "GitHub Actions" as the source in the repository settings).

## Code layout

| Path | |
|---|---|
| `reference/default/` | Rules as data, shared by both parts: checklist criteria, rate sheets, disclosures, phrases, judgment features, reasons, human checklist |
| `src/extract/`, `src/checks/` | Deterministic engine: claim extraction with verbatim spans; hard criteria evaluated with the rules in effect on a date |
| `src/review/model.ts` | Records: submissions, versions, findings, dispositions, decisions, escalations, templates, events |
| `src/review/precheck.ts` | Turns engine results into blocking / advisory / needs-a-person findings with fixes and insertable wording; intake rules; human checklist |
| `src/review/workflow.ts` | Every action, with its guards, audit events and notifications |
| `src/review/routing.ts` | Lanes, auto-assignment, queue order, launch risk |
| `src/review/impact.ts`, `rules.ts` | Rate-change impact; rules with published rate changes; templates |
| `src/review/metrics.ts` | Dashboard metrics, rule performance, missed-by-automation, team norms |
| `src/review/pipeline.ts` | Stages and the moves between them, replayed from the audit log; weekly stage snapshots |
| `src/review/probability.ts` | The probability model: Markov chain by stage or by stage and round, Dirichlet posterior, outcome chances, time to a decision, and its checks |
| `src/creative/` | File readers: `pdf.ts` (pdf.js text layer to lines with type sizes; pages with no text layer, images), `html.ts` (visible text of a saved page; title and search description, hidden passages, images, scripts) |
| `src/review/creative.ts` | What files add to the pre-check: findings in the file's own text but not the ad text, and one needs-a-person finding per file for what wasn't read |
| `scripts/lib/`, `samples/creative/` | The sample holiday mailer (PDF, built in code with pdf-lib) and landing page |
| `src/review/history.ts` | Past decisions: records from the audit importer, the Excel-era baseline, file checks and search |
| `src/import/history.ts`, `scripts/import-history.ts` | `npm run history`: builds a history file from trackers, emails, copy and manual links |
| `src/review/export.ts` | Tracker CSV (audit-compatible) and evidence packs |
| `src/review/demo/` | Synthetic copy composer and the deterministic simulation behind the demo data |
| `web/` | React app (Vite). `store.ts` runs workflow actions on the state and keeps tabs in step; `historyStore.ts` keeps imported past decisions; `lib/readCreative.ts` reads attached files, loading pdf.js the first time a PDF is attached; `pages/` has one file per screen |
| `test/review/` | Workflow guards, pre-check and copy composer, seed invariants, rate change, export round trip, pipeline replay, probability model, history import and search |
| `src/cli.ts`, `src/import/`, `src/model/`, `src/analysis/`, `src/report/` | The historical audit: [docs/AUDIT.md](docs/AUDIT.md) |
