# Pilot plan: proving ClearPath Review on real work

The demo's numbers are simulated. They show what the dashboard measures, not results. This plan
describes how to get real numbers: a time-boxed pilot on one slice of ClearPath's marketing, with
targets set before it starts and a go / no-go decision at the end.

Every target below is an **assumption to agree with the compliance lead before the pilot**, not
a promise. The example figures use the industry norms assumed in the main README: 3-10 business
days from submission to decision, 2-3 rounds per item, and 30-60% of reviewer time spent on
routine checks. The real starting point comes from ClearPath's own tracker in weeks 1-2.

---

## 1. Scope

| | |
|---|---|
| **Products** | Personal loans only. One product keeps the rules small enough to tune within the pilot, and personal loans carry most of the routine defects (APR range, trigger terms, prequalification wording). Mortgages stay out because their rules are wider and the risk is higher. |
| **Channels** | Paid social, paid search and email from internal requesters. One tier-1 affiliate partner joins in week 5, once the internal flow is stable. |
| **People** | The compliance marketing lead, two reviewers, three to five requesters, one affiliate manager and one partner contact. Counsel signs off the rules and decides on the use of any audit figures (section 5). |
| **Everything else** | Stays on Excel and email for the length of the pilot. |
| **Length** | 8 weeks: weeks 1-2 to prepare and measure the baseline, weeks 3-8 live. |

### Before day one
- **ClearPath's real rules.** The illustrative checklist, rate sheets and disclosures in
  `reference/default/` are replaced with ClearPath's own, and compliance and counsel sign them off.
  Each pre-check and approval records the rules version, so a later rule change can't blur the
  results.
- **A shared, hosted instance.** The demo keeps data in one browser, which a team can't share.
  The pilot needs the minimum of the "real backend" gap: one instance inside ClearPath's network,
  sign-on, and the workflow rules enforced on the server.
- **Requesters use the tool for the pilot slice.** Ads in scope are submitted only through the
  tool, so the numbers aren't split between the tool and email.

---

## 2. Baseline (weeks 1-2)

Measure the same slice from the Excel tracker, over the last 3-6 months, with the same
definitions as the dashboard (section 3):

- **Time to decision:** business days from "Date In" to the decision date. Use only rows with a
  real decision date, as the history import does for the demo's baseline.
- **Rounds:** the tracker's round column.
- **First-round approval:** approved items decided in round 1, out of all decided items.
- **Reviewer throughput:** decisions per reviewer per week.

The tracker is messy, so record how many rows were usable. `npm run history` (see the README)
runs the audit's importer for normalization only (statuses, products, dates) and prints the
usable and left-out rows and every data problem. Importing its file under *Past decisions* puts
the first three figures on the dashboard as the Excel-era baseline, and gives reviewers the
searchable past decisions from day one. The file also has each row's reviewer and decision date,
which give reviewer throughput. These are operational figures. The audit's
findings about past decisions are privileged and are not part of the baseline (section 5).

If the tracker can't support a figure, for example because rounds weren't recorded, run the tool
in **shadow mode** during weeks 1-2. Reviewers decide in Excel as usual, and requesters also run
the pre-check, which gives a baseline for the pre-check measures without affecting any decision.

---

## 3. What is measured, and the targets

Each metric is computed exactly as the dashboard computes it (`src/review/metrics.ts`) and
reported over weeks 5-8. Weeks 3-4, the first two live weeks, are learning time: reported but not judged.

### Throughput: the brief's goal

| Metric | Definition (as the dashboard computes it) | Target | Example |
|---|---|---|---|
| **Rounds per reviewed item** | Mean decided version number over items a person reviewed (template matches excluded) | **30% fewer** than baseline | 2.4 → 1.7 |
| **First-round approval** | Share of reviewed items approved on version 1 | **+20 points** | 35% → 55% |
| **Time to decision** | Median business days from first submission to the first decision | **40% faster** | 6 → 3.5 days |
| **Rounds within SLA** | Share of rounds decided within the SLA (3 business days) | **90% or more** | - |
| **Reviewer throughput** | Decisions per reviewer per week, with the same reviewers | **30% more** | 25 → 33 |
| **Fixed before submitting** | Blocking findings fixed while drafting, out of all blocking findings seen (fixed + still present at submission) | **60% or more** | - |

### Guardrails: quality must not drop

A faster process that approves more mistakes is a failure. These are checked every week.

| Guardrail | How it's checked | Limit |
|---|---|---|
| **Hard-rule approvals** | A second reviewer re-checks a random 10% of approvals each week against the checklist | **None** that are live; any one found is fixed the same day and its cause written down |
| **Noisy blocking rules** | Dismissal rate per blocking rule (dashboard, *Rule performance*) | **30% or less** per rule with at least 10 decisions; a rule above it is fixed or downgraded within the week |
| **Missed by automation** | Findings reviewers add by hand, per 100 items (dashboard, *Missed by automation*) | **Falls over the pilot**; each repeated phrasing gets a rule proposal |
| **Template spot checks** | Failed spot checks out of all spot checks | **2% or less**; any failure stops automatic approval for that template until compliance re-approves it |
| **Escalations** | Business days from escalation to legal's answer | **2 or less** (the configured due date) |
| **Adoption** | Ads in the pilot slice submitted through the tool, out of all such ads | **95% or more** |

### How sure the numbers are
- Four judged weeks of a personal-loan slice give roughly 100-300 decided items. That's enough
  for rates to land within about ±6-10 points. It isn't enough for small per-rule rates, which is
  why rule guardrails need at least 10 decisions.
- Report rates with 95% Wilson intervals (`wilson` in `src/util/stats.ts`, as the dashboard
  already does for rule dismissal rates). Report time and rounds
  with the *Probability model* page, which fits the audit log and gives intervals for expected
  rounds and days to a decision.
- Compare like with like: the same product, channels and season. A holiday-campaign week isn't
  comparable to a quiet one.

---

## 4. Weekly routine

- **Monday, 30 minutes (lead and reviewers):**
  - Read the dashboard: throughput, SLA, *Rule performance* and *Missed by automation*.
  - Agree on rule fixes for the week. The lead approves each change and records the new rules
    version.
- **Throughout the week:** the 10% second-review sample and the template spot checks.
- **Friday:** export the tracker CSV and the audit log (*Audit log* page) as the week's record.

---

## 5. Decisions at the end of week 8

| Result | Decision |
|---|---|
| At least 4 of the 6 throughput targets met, and no guardrail breached | **Go:** widen to credit cards, then more affiliates, then mortgages |
| Guardrails held, but fewer than 4 targets met | **Adjust and extend 4 weeks:** look at rounds and missed findings to see what's holding it back |
| A guardrail breached and not fixed within the week | **Stop and review:** fix the cause before going on |

**Using the historical audit.** The counsel-directed audit can say how often past approvals
broke a hard rule, which would be the natural comparison for the first guardrail. Its findings
are privileged. Whether any of it can be used as a pilot baseline, and in what form, is
counsel's decision. Without that, the 10% second-review sample is the measure.

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| Two systems at once (Excel for everything else) | Keep the slice small and fixed; tell requesters which ads go where |
| False flags annoy requesters and slow reviewers | The weekly rule review; the 30% dismissal limit |
| Requesters keep emailing | Compliance declines out-of-tool submissions for the slice |
| The rules miss something | The second-review sample; *Missed by automation*; reviewers still check everything by eye |
| Real ads in a new system | Hosted inside ClearPath's network; no cloud model; access by role |
| Someone quotes the demo's numbers | They are simulated and are never a baseline or a result |
