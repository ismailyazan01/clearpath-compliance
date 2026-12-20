# Default reference data (illustrative)

Everything the audit treats as "the rules" lives here as data, not code, so compliance
can review and version it. ClearPath Financial is fictional; the criteria, citations,
rates and disclosures below are **illustrative assumptions** for the take-home, written
from the general shape of the regulations. They are not legal advice and are not a
complete compliance program.

| File | What it holds |
|---|---|
| `meta.json` | Version label for this reference set (recorded in every run manifest) |
| `company.json` | Company facts used by checks: NMLS ID, postal address, compliance mailboxes |
| `criteria.json` | Hard checklist criteria: who they apply to, when they took effect, regulatory source, which deterministic check runs them |
| `rate-sheets.json` | Product terms by effective date (APR ranges, intro offers, fees) |
| `disclosures.json` | Approved disclosure library, versioned by effective date |
| `phrases.json` | Phrase lists: approval language, banned phrases, negation cues, rate/non-rate context |
| `judgment-features.json` | Judgment-call features the consistency model learns reviewer norms for |
| `reasons.json` | Fixed taxonomy of rejection / revision / acceptance reasons, with the feedback patterns that map reviewer comments to them |
| `exceptions.json` | Patterns that mark documented exceptions (legal sign-off etc.) in notes and emails |
| `policy-periods.json` | Periods during which reviewer guidance was unchanged; decisions are compared only within the same context |

Dates are inclusive `effectiveFrom`, exclusive `effectiveTo` (ISO `YYYY-MM-DD`).
