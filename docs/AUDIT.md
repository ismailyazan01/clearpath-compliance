# Historical consistency audit (counsel-directed)

ClearPath Financial is fictional. This is the second part of the repository (the first is the
review workspace, described in the [main README](../README.md)). It audits **past** review
decisions, made in Excel and email, for consistency before anything is automated.

The audit reads the review history (tracker spreadsheets, review emails and the copy that was
decided on) and answers four questions:

1. **Did we approve anything that breaks a hard rule?** Examples: a teaser rate without the APR
   range, "pre-approved" in a prequalification ad, or a missing NMLS ID. Ads that may still be
   live are listed first.
2. **Were judgment calls consistent?** The audit flags decisions the team's own track record
   makes very unlikely: an approval most similar ads were rejected for, or the reverse.
3. **Are reviewers calibrated with each other?** It shows which reviewers approve hard-rule
   failures, or judgment patterns, at a rate different from the rest of the team.
4. **What can we learn from the history?** It produces the most common rejection reasons with
   quoted evidence, cleaned labels for back-testing a future pre-check, and suggested rules.

It is built to be **deterministic and local**:

- No cloud service sees the data.
- No language model is needed. An optional local model can only *add* reason labels, and every
  label it adds must quote the source verbatim, which code checks.
- Re-running the audit on the same inputs reproduces every output byte for byte.

> **Run it at the direction of counsel.** The audit can create a record of past non-compliant
> approvals. Read [Legal and privilege](#legal-and-privilege) before running it on real data.

---

## Contents

- [Legal and privilege](#legal-and-privilege)
- [Quick start](#quick-start)
- [How the pipeline works](#how-the-pipeline-works)
- [Inputs](#inputs)
- [Outputs](#outputs)
- [Reading the results](#reading-the-results)
- [Human verification of the reason labels](#human-verification-of-the-reason-labels)
- [Rules as data](#rules-as-data)
- [Optional local LLM](#optional-local-llm)
- [Demo dataset and results](#demo-dataset-and-results)
- [Assumptions](#assumptions)
- [Limitations](#limitations)
- [Development](#development)

---

## Legal and privilege

*This section describes how the tool supports a privileged review. It is not legal advice.*

**Why counsel.** If a consistency audit finds that the company approved non-compliant ads, the
audit itself can become evidence. Commissioning it through counsel, for the purpose of getting
legal advice, is the usual way to keep the analysis protected. That protection is
attorney-client privilege and attorney work product.

**What the tool does to support that:**

- **It refuses to run on real data without `--counsel` and `--matter`.** The first names the
  directing attorney; the second is the matter reference. `--demo` bypasses this and is only for
  the synthetic demo data.
- **It labels every output.** Each CSV, JSON and HTML file carries the banner *"Privileged &
  Confidential: Attorney-Client Communication / Attorney Work Product. Prepared at the direction
  of counsel (…) for matter …"*.
- **It writes outputs owner-only.** The output directory is `0700` and its files are `0600`.
- **It logs runs and exports.** Every audit run and every verification-sample export is appended
  to an access log (`access-log.jsonl`). Each entry records the time, OS user, counsel, matter,
  input digest and files written.
- **It writes a manifest.** The manifest records SHA-256 hashes of every input, the reference
  data and every output, so counsel can show exactly what was analyzed and that the results were
  not altered.

**What the tool cannot do:**

- **Create privilege.** Whether privilege or work-product protection applies is decided by
  counsel and ultimately a court. It depends on who directed the work, why, and who received it.
  A banner on a file does not make it privileged.
- **Protect the underlying facts.** Privilege covers the analysis and the communications about
  it. The ads, tracker rows, emails and approval decisions are ordinary business records. They
  stay discoverable, and a regulator can still ask about them directly. Running the audit
  through counsel does not hide that an ad ran.
- **Postpone fixing live problems.** Privilege does not pause the duty to stop or fix an ad that
  is still running and breaks a rule. The report lists live and possibly-live hard-rule approvals
  first for that reason. Counsel decides on any further steps, such as remediation, refunds or
  notifications. The audit does not make that decision.
- **Keep business reuse protected automatically.** Some outputs are designed for later
  operational use: the cleaned labels, the suggested rules and the fast-lane candidates. Using
  privileged work product for ordinary business purposes can weaken the protection. Counsel
  should decide what can leave the privileged group and in what form. One option is a separate
  business version, released after counsel's review.

**Handling practice:**

- Write outputs to counsel-controlled storage, outside this repository. `.gitignore` excludes
  `audit-runs/`, but `--out` can point anywhere.
- Don't forward reports outside the privileged group without counsel's approval.
- The access log is a plain append-only file, not a tamper-proof audit trail. Keep it with the
  outputs, on storage with its own access controls.

---

## Quick start

Requires Node 20 or later.

```bash
npm install
npm test                # unit tests plus an end-to-end run on the synthetic demo
npm run demo:audit      # audit the bundled synthetic data -> audit-runs/demo/report.html
```

To regenerate the synthetic data, run `npm run demo:generate`. It is deterministic: the same seed
produces the same bytes.

### Running on real data

```bash
npm run audit -- \
  --tracker /secure/exports/review-tracker-2024.xlsx \
  --tracker /secure/exports/review-tracker-2025-2026.xlsx \
  --emails  /secure/exports/compliance-mailbox/ \
  --copy    /secure/exports/final-copy/ \
  --links   /secure/exports/manual-links.csv \
  --as-of   2026-12-20 \
  --counsel "J. Park, Deputy General Counsel" \
  --matter  "LEG-2026-014" \
  --requested-by "Compliance Director" \
  --out /secure/privileged/consistency-audit-2026-12-20
```

| Option | Meaning |
|---|---|
| `--tracker` | Tracker workbook(s): `.xlsx` (all sheets), `.csv` or `.tsv`. Repeatable. |
| `--emails` | Directory of `.eml` files (searched recursively), exported from the review mailbox. |
| `--copy` | Directory of `<item id>.txt` files holding the copy as decided. Takes precedence over a "Final Copy" column. |
| `--links` | CSV (`email_file,item_id`) linking emails that carry no item ID. |
| `--as-of` | Date that live status is judged against, e.g. an expiry date before it means "not live". Recorded in the manifest. |
| `--counsel`, `--matter` | Required for real data. Printed in every banner and log entry. |
| `--reference` | Reference data directory (default `reference/default`). |
| `--verification` | A completed verification sample (see [Human verification](#human-verification-of-the-reason-labels)). |
| `--alpha` | Judgment flag threshold (default `0.05`). |
| `--min-support` | Minimum comparable cases before the model may flag (default `30`). |
| `--folds` | Cross-validation folds (default `5`). |
| `--default-year` | Year to assume for dates written without one, when neither the ID nor the sheet name gives it. |
| `--access-log` | Access log path (default `<out>/../access-log.jsonl`). |
| `--llm ollama --llm-model <name>` | Optional local model, off by default (see [Optional local LLM](#optional-local-llm)). |

Run `npm run cli -- --help` for the full help.

---

## How the pipeline works

```
 tracker.xlsx/csv ─┐
 review emails ────┼─► 1 import & link ─► 2 categorize feedback ─► 3 hard-rule check ─┐
 decided copy ─────┘                       (fixed reason list,       (rules in effect   │
                                            verbatim quotes)          on decision date) │
                                                                                         ▼
     6 outputs ◄── 5 documented exceptions ◄── 4 judgment consistency model ◄────────────┘
  (review list,     (change disposition,        (logistic regression, same
   reviewers,        never clear a flag)         product / channel / policy period,
   labels, rules)                                out-of-fold, minimum support)
```

**1. Import and link** (`src/import/`)

- **Header mapping.** Header rows are found automatically, even below a title row. Column names
  are mapped through an alias table: "Request #", "Approved Date", "Final Copy", "Live?", and
  similar.
- **Normalization.** Statuses, products, offer types and channels are normalized. For example,
  "Paid Social - Meta" becomes channel `paid_social` with platform `meta`, and "Affiliate:
  LoanLantern" becomes channel `affiliate` with partner `LoanLantern`.
- **Dates.** Mixed formats are parsed: ISO, `12/2/25`, `Dec 2, 2025` and Excel serials. A date
  with no year takes it from the item ID or sheet name, and the inference is recorded.
- **Emails.** Emails are linked to items **only** by:
  - an exact item ID in the subject or body;
  - the manual links file;
  - an exact `In-Reply-To`/`References` match to an already-linked message.

  There is no fuzzy matching. Unlinked emails are listed so someone can link them by hand.
  Quoted history (`>` lines, "On … wrote:") is stripped, so earlier rounds aren't counted twice.
- **Data issues.** Duplicates, missing IDs, unknown statuses, unparseable dates and conflicting
  copy become data-quality issues. They are never silently guessed.

**2. Categorize feedback** (`src/categorize/`)

- Reviewer notes and compliance-authored emails are split into sentences.
- Each sentence is matched against a **fixed taxonomy** of reasons, in four groups: hard-rule,
  judgment, process (missing info, landing page, legibility, fair lending) and acceptance (clean,
  template, fixed, legal sign-off, conditional).
- Every label keeps the exact quote and sentence it came from.

**3. Hard-rule check** (`src/extract/`, `src/checks/`)

- **Extraction.** Claims are extracted from the decided copy by deterministic patterns: rates,
  APR ranges, "as low as", payments, terms, representative examples, intro periods, go-to rates,
  annual fees, NMLS IDs, approval language, banned phrases, credit-impact claims, opt-out and
  unsubscribe text, the postal address and affiliate disclosure.
- **Negation.** "Approval is not guaranteed" is negated within its clause. "No hassle, get
  approved today" is not.
- **Approved disclosures.** Text inside an approved disclosure is exempt from phrase rules.
- **Rules in effect.** Each criterion is evaluated against the rules **in effect on the decision
  date**: rate sheet, disclosure versions and the criterion's own effective dates. A 2024 ad is
  judged by 2024 rules.
- **All-or-nothing.** One failed criterion fails the item, however many others pass. Two bad
  claims and five good ones is still a failure.
- **Missing information never passes.** No copy, no decision date or an unknown segment gives
  **not assessed**, never pass.

**4. Judgment consistency model** (`src/model/`)

Judgment features are phrases where the team decides case by case: superlatives, "instant",
urgency, "debt-free", savings claims, testimonials, "free" and speed claims.

- **The model.** An L2-regularized logistic regression predicts *approve vs reject* from those
  features plus product, offer type, channel and policy period. Comparisons therefore stay
  within comparable context.
- **Determinism.** The fit uses Newton's method with a Cholesky solve, so it is deterministic.
- **Out-of-fold scoring.** Each decision is scored by a model that never saw it: 5 folds,
  assigned by a hash of the item ID.
- **Flags.** A decision is flagged when the model gave the observed outcome a probability below
  `alpha` (5%) **and** there is enough support. Support means every feature the item has
  appears in at least 30 training cases, and its product × offer-type segment has at least 30.
  Items below that are marked *insufficient data*, not flagged.
- **Exclusions.** Hard failures, not-assessed items, documented exceptions and rejections for a
  recorded non-wording reason (e.g. missing landing page) are left out of the model, so they
  don't distort what "normal" looks like.

**5. Documented exceptions** (`src/analysis/exceptions.ts`)

"Per legal", "exception approved", "approved with conditions" and similar phrases in notes or
compliance and legal emails are recorded with their quote. An exception **changes a flag's
disposition** to *documented exception: verify*. It never removes the flag.

Anyone can type "per legal" into a notes column. Treating that text as an automatic clearance
would make it a way to hide a bad approval.

**6. Outputs.** See [below](#outputs).

---

## Inputs

**Tracker.** One row per review item. Recognized columns, with any of their common aliases:

- ID
- date in
- requester
- channel and partner
- product and offer type
- description
- reviewer
- status
- rounds
- target launch
- approved/decision date
- notes
- final copy
- live
- expiry

Columns the tool doesn't recognize are kept in the raw record and listed as an assumption.

**Emails.** `.eml` files exported from the review mailbox. A message counts as compliance
feedback when it is sent from a configured compliance mailbox or domain, or by a person who
appears as a reviewer in the tracker.

**Copy.** The text of the version that was approved or rejected, as `<id>.txt` or a tracker
column. Images and video need a transcript first; this tool reads text only.

---

## Outputs

Every file carries the privilege banner (a `#` comment line in CSVs).

| File | What it holds |
|---|---|
| `report.html` | Self-contained report for counsel and the compliance lead: needs-attention-now first, then everything below in readable form. |
| `flags.csv` | The review list. One row per flag: tier, disposition, live status, reviewer, failed criteria, verbatim evidence (or what was *missing*), documented exceptions. |
| `approved-not-assessed.csv` | Approved items the hard check could not assess (e.g. no copy). They need a person; they are not presumed fine. |
| `reasons.csv` | Rejection and revision reasons by frequency, with share of items, approval-after-revision rate, and whether the copy check agrees. |
| `acceptance-reasons.csv` | Why things were approved: clean, template, fixed, legal, conditional. |
| `probability-matrix.csv` | Approval rate for each judgment feature × product, with 95% Wilson intervals. |
| `model-coefficients.csv` | The judgment model's weights as odds multipliers. |
| `reviewer-consistency.csv` | Per reviewer: decisions, approval rate, hard-fail approvals vs team (z-test), judgment flags. |
| `reviewer-feature-consistency.csv` | Per reviewer × feature: approval rate vs the rest of the team; *looser / stricter / in line / too few cases*. |
| `suggested-rules.csv` | Candidates: features that are almost never approved (make a hard rule), almost always approved (fast lane), process reasons to add to intake, hard reasons the copy check rarely confirms (check coverage), reviewer calibration. |
| `clean-labels.csv` | One row per item with `labelStatus` and `useForBacktest`: only decisions consistent with the rules and the team's pattern are recommended as training and back-test labels. |
| `data-quality.csv` | Warnings (need a look) and recorded assumptions (info), with file, sheet and row. |
| `findings.json` | Everything above in machine-readable form, per item. No timestamp, so it is byte-identical on re-run. |
| `manifest.json` | Run time, tool version, config, authorization, SHA-256 of every input, the reference data and every output. |

---

## Reading the results

| Tier | Meaning |
|---|---|
| **critical** | Approved despite a hard-rule failure, open (no documented exception), and **live or possibly live**. Fix these first. |
| **high** | Approved despite a hard-rule failure, open, not known to be live. Or: approved against the team's pattern while live. |
| **medium** | Hard-rule failure with a documented exception to verify, or approved against pattern (not live). |
| **low** | Rejected against the team's pattern, i.e. possibly too strict. A throughput issue, not a compliance one. |

**Live status** comes from the status column (e.g. "Live"), a live column, or an expiry date
compared with `--as-of`. An approved item with no expiry and no live information is **unknown**,
not "not live".

**A judgment flag means "unusual for this team", not "wrong".** The model learns what this team
has done, so "consistent" is not the same as "compliant". A habit the whole team shares will not
show up as a judgment outlier; only the hard rules catch those. With thousands of decisions, a
few unusual-looking ones are expected by chance, so judgment flags are a list for a person to
review, not findings.

Reviewer comparisons use |z| ≥ 2.58 (about 1% two-sided) with at least 15 cases on each side.
That threshold limits chance findings across many reviewer × feature comparisons.

---

## Human verification of the reason labels

The reason categorization is pattern-based. Its accuracy is **measured, not assumed**:

```bash
# 1. export a stratified sample (up to N labels per reason; deterministic)
npm run cli -- sample --findings /secure/privileged/audit/findings.json \
                      --out /secure/privileged/audit/verification-sample.csv --per-reason 10
# 2. a reviewer fills in is_correct (Y/N), verifier, comment
# 3. re-run the audit with the completed sample
npm run audit -- ...same options... --verification /secure/privileged/audit/verification-sample.csv
```

The report then shows overall and per-reason precision with 95% Wilson intervals. Labels judged
incorrect are excluded from the reason counts. Until a sample is checked, the report says the
labels are *not yet checked by a person*. The sample export is logged in the access log.

---

## Rules as data

The checklist lives in `reference/default/` as JSON, not code, so compliance can review it,
version it and diff it. See [`reference/default/README.md`](../reference/default/README.md). It holds:

- **Criteria** with applicability (product, offer type, channel), effective dates, a regulatory
  citation, and the deterministic check that runs each one.
- **Rate sheets and disclosure versions** by effective date.
- **Phrase lists:** approval language, banned phrases, negation cues, rate context.
- **Judgment features, the reason taxonomy, exception patterns and policy periods.**

The reference data is validated on load. Validation covers unknown check names, overlapping rate
sheets, gaps between policy periods, invalid regexes and dangling references. Its version and
hash go into every manifest.

**The bundled reference data is illustrative.** It is written for a fictional company from the
general shape of Reg Z (12 CFR 1026.16/.24), UDAAP, the Fair Housing Act advertising rules,
TCPA, CAN-SPAM and the FTC Endorsement Guides. Compliance and counsel would need to replace it
with ClearPath's actual checklist, rate history and disclosure library.

---

## Optional local LLM

Off by default. The deterministic pipeline is complete without it.

`--llm ollama --llm-model <model>` sends reviewer *feedback* sentences to a model on
`127.0.0.1` only (configurable with `--llm-url`). The copy is never sent. Requests use
temperature 0 and a fixed seed. Guardrails, enforced in code:

- The model can only **add** reason labels. It can't remove or change one, and it never touches
  the hard-rule check, the judgment model or any flag.
- Each proposed label must use an ID from the fixed taxonomy, apply to the item's segment, and
  quote text found **verbatim** in the feedback sentence. Anything else is discarded and counted
  (`llm` stats in `findings.json`).
- Labels are marked `method: llm`, so the verification sample can measure them separately.
- If the model can't be reached, the run stops and writes nothing. An unreadable answer adds no
  labels for that item and is counted. The hard-rule check and every flag are identical with or
  without the model, and a test against a stand-in local server checks this.

---

## Demo dataset and results

`samples/demo/` is **synthetic** (`npm run demo:generate`, seed `20261201`). It mimics a messy
real history:

- **Tracker.** 2,476 tracker rows over three yearly sheets (2024–2026), with layouts that change
  between years: a title row, a column renamed from "Approved Date" to "Decision Date", and an
  Offer Type column added later.
- **Mess.** Mixed date formats, "R2"-style rounds, pending rows, an unknown status, a duplicate
  ID, a row with no ID, an "Auto loan" product and an "Events" channel.
- **Emails.** 2,188 `.eml` files in reply threads. Some carry no item ID and are linked only
  through the thread or the manual links file.
- **Copy.** 2,399 copy files.
- **Planted cases.** 31 cases with known expected outcomes, among them:
  - an approval with two hard failures and five passing criteria;
  - a stale rate on a date after the rate sheet changed, with a control before it;
  - a rule-change boundary (PQ-03);
  - a retired disclosure version;
  - a wrong NMLS ID;
  - a missing opt-out on a live SMS;
  - a legal-sign-off exception;
  - negation and cash-back controls;
  - 8 approved and 4 rejected judgment outliers.
- **Reviewer drift.** One reviewer misses hard defects more often. Another is looser on
  superlatives.
- **Answer key.** `answer-key.json` holds the ground truth. It is used only by tests, never by
  the audit.

Results of `npm run demo:audit` (about 2.5 seconds):

| | |
|---|---|
| Items / decided | 2,476 / 2,434 |
| Approved despite a hard-rule failure | 37 (36 open, **9 critical**: live or possibly live, 1 documented exception) |
| Approved / rejected against the team pattern | 8 / 10 |
| Approved items not assessable | 2 |
| Hard-check result vs ground truth | **0 mismatches** across 2,430 decided, assessable items |
| Planted cases found | **31 / 31** |
| Reviewer drift | Hard-fail outlier detected (z = 6.3). Looser-on-superlatives reviewer detected (z = 8.3). |

**Read the 0 mismatches with care.** The synthetic copy was generated with the same vocabulary
the extraction patterns look for. The result shows the pipeline is correct end to end, from
import through linking, rules by date, the model and the flags. It does **not** show accuracy on
real ClearPath copy. Real copy will contain phrasings the patterns miss. That is why the
verification sample, the *not assessed* bucket and the "copy check agrees" column exist. A real
deployment should start with a counsel-approved pilot on one product line, with a person
checking a sample of hard-rule results as well as reason labels.

---

## Assumptions

- **Unit of review.** One tracker row is one review item. Its final status is the decision. Its
  decision date is the "approved/decision date" column, falling back to "date in" (recorded as
  an assumption).
- **Copy.** The copy file or column holds the version that was decided, not an earlier draft.
- **Offer type.** If there is no offer-type column, it is inferred from wording: "prequal" or
  "check your rate" means prequalification, and mortgage defaults to prequalification. The
  inference is recorded.
- **Policy periods.** Policy periods (`policy-periods.json`) mark when reviewer guidance changed.
  Judgment decisions are compared only within the same period.
- **Compliance authorship.** Compliance-authored feedback is identified by mailbox, domain or a
  reviewer's name. For multi-round items, only the **last** compliance email is treated as the
  reason for the final decision; earlier rounds describe drafts.
- **Thresholds.** `alpha = 0.05`, minimum support 30, 5 folds, L2 = 1, reviewer |z| ≥ 2.58 with
  n ≥ 15, and suggestions need n ≥ 30. These are configurable and recorded in the manifest.

## Limitations

- **Text only.** Images, video, fine-print legibility and landing pages are outside the copy
  check. They appear only as process reasons from reviewer feedback.
- **Pattern-based extraction.** Extraction is deterministic and explainable, but it can miss
  phrasings outside the reference patterns. A missed claim can make a criterion *not triggered*
  when it should fail. Hence the human verification and the coverage check in the suggestions.
- **No fuzzy email linking.** Emails without an ID or a thread link stay unlinked until someone
  adds them to the manual links file.
- **Text-based exception detection.** Exceptions are found from text, so they require human
  confirmation (see above).
- **Scale.** The audit runs in memory. It has been tested to about 2,500 items in about 2.5
  seconds and should handle tens of thousands. Larger histories are untested.
- **Dependency advisories.** `npm audit` reports advisories in `exceljs`'s transitive
  dependencies: `unzipper` (Zip Slip, high), plus `glob` and `uuid` (moderate). The tool only
  reads workbooks into memory and never extracts archives to disk. Even so, open only tracker
  files from trusted internal sources until `exceljs` publishes fixed dependencies.

---

## Development

```bash
npm run typecheck   # tsc, strict
npm test            # vitest
```

| Path | |
|---|---|
| `src/import/` | tracker (xlsx/csv), email (.eml) parsing and linking, copy attachment, normalization |
| `src/extract/claims.ts` | deterministic claim extraction with verbatim spans |
| `src/checks/hard.ts` | hard criteria (registry of checks referenced by `criteria.json`) |
| `src/categorize/` | feedback → reason labels, optional local LLM, human verification |
| `src/model/` | logistic regression and the judgment consistency model |
| `src/analysis/` | exceptions, flags, reasons, probability matrix, reviewers, suggestions |
| `src/report/` | CSV/JSON/HTML outputs and manifest |
| `src/privilege.ts` | authorization gate, banner, owner-only writes, access log |
| `src/demo/generate.ts` | synthetic demo data with planted cases and answer key |
| `reference/default/` | rules as data (illustrative) |
| `test/` | unit tests, plus an end-to-end test that regenerates the demo, runs the audit twice, and checks the answer key, byte-identical re-runs, file permissions, banners, the authorization gate, and a messy CSV tracker under counsel direction |
