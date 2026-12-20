// Self-contained HTML report for counsel and compliance leadership. No external assets.

import type { AuditResult } from '../pipeline.js';
import type { Flag, ItemFinding } from '../types.js';
import { banner } from '../privilege.js';
import { INFO_ISSUE_CODES } from '../types.js';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pct = (x: number | undefined) => (x === undefined ? '' : `${(x * 100).toFixed(x < 0.01 && x > 0 ? 1 : 0)}%`);
const label = (s: string) => s.replace(/_/g, ' ');

const TIER_LABEL: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const KIND_LABEL: Record<string, string> = {
  hard_rule_approval: 'Approved despite hard-rule failure',
  approved_against_pattern: 'Approved against team pattern',
  rejected_against_pattern: 'Rejected against team pattern',
};
const LIVE_LABEL: Record<string, string> = { live: 'Live', possibly_live: 'Possibly live', not_live: 'Not live', unknown: 'Unknown' };

function table(head: string[], rows: string[][], cls = ''): string {
  if (rows.length === 0) return '<p class="muted">None.</p>';
  return `<div class="scroll"><table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
}

function flagRow(f: Flag): string[] {
  const evidence = f.evidence.slice(0, 4).map((e) => `<div class="q"><span class="tag">${esc(e.criterionId ?? e.feature)}</span> ${e.quote !== undefined ? `“${esc(e.quote)}”` : `<i>Missing:</i> ${esc(e.missing)}`}</div>`).join('');
  const exc = f.exceptions.filter((e) => e.kind !== 'conditional').map((e) => `<div class="q exc"><span class="tag">${esc(label(e.kind))}</span> “${esc(e.quote)}” <span class="muted">(${esc(e.source)})</span></div>`).join('');
  return [
    `<span class="tier ${f.tier}">${TIER_LABEL[f.tier]}</span>`,
    `<b>${esc(f.itemId)}</b><div class="muted">${esc(f.decisionDate)}</div>`,
    `${esc(KIND_LABEL[f.kind])}${f.disposition === 'documented_exception_verify' ? '<div class="pill">documented exception: verify</div>' : ''}`,
    `<span class="live ${f.live}">${LIVE_LABEL[f.live]}</span>`,
    esc(f.reviewer ?? ''),
    `${esc(label(f.product ?? ''))}<div class="muted">${esc(label(f.offerType ?? ''))} · ${esc(label(f.channel ?? ''))}</div>`,
    `${esc(f.summary)}${evidence}${exc}`,
  ];
}

export function renderHtml(r: AuditResult): string {
  const b = banner(r.authorization);
  const c = r.counts;
  const auth = r.authorization;
  const urgent = r.flags.filter((f) => f.tier === 'critical');
  const rest = r.flags.filter((f) => f.tier !== 'critical');
  const flagHead = ['Tier', 'Item', 'Finding', 'Live', 'Reviewer', 'Segment', 'Why (verbatim evidence)'];
  const ftitle = new Map(r.matrix.rows.map((m) => [m.feature, m.title]));
  const issueCounts = new Map<string, number>();
  for (const i of r.issues) issueCounts.set(i.code, (issueCounts.get(i.code) ?? 0) + 1);
  const ver = r.verification;

  const notAssessedRows = r.notAssessedApprovals.slice(0, 100).map((f: ItemFinding) => [
    esc(f.item.id), esc(f.item.decisionDate ?? ''), esc(f.item.reviewer ?? ''), `<span class="live ${f.item.live}">${LIVE_LABEL[f.item.live]}</span>`, esc(f.hard.notAssessedReason ?? ''),
  ]);

  const matrixHead = ['Judgment feature', ...r.matrix.columns.map((col) => esc(col === 'all' ? 'All products' : label(col)))];
  const matrixRows = r.matrix.rows.map((m) => [
    `${esc(m.title)}<div class="muted">${esc(m.feature)}</div>`,
    ...r.matrix.columns.map((col) => {
      const cell = m.cells[col];
      if (!cell.n) return '<span class="muted">-</span>';
      const shade = cell.rate === undefined ? '' : cell.rate < 0.2 ? 'lo' : cell.rate > 0.8 ? 'hi' : 'mid';
      return `<span class="cell ${shade}">${pct(cell.rate)}</span><div class="muted">${cell.approvals}/${cell.n} · CI ${pct(cell.ci?.[0])}-${pct(cell.ci?.[1])}</div>`;
    }),
  ]);

  const reviewerNotable = r.reviewers.byFeature.filter((x) => x.finding === 'looser' || x.finding === 'stricter');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Historical Consistency Audit${auth.matter ? ` - ${esc(auth.matter)}` : ''}</title>
<style>
:root{--ink:#1d2430;--muted:#5f6b7a;--line:#dde2e8;--bg:#f6f7f9;--crit:#b42318;--high:#c4560a;--med:#946200;--low:#3d5a80;--ok:#1f7a4d}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:var(--bg)}
.banner{background:#7a1010;color:#fff;padding:10px 24px;font-weight:600;font-size:12.5px;letter-spacing:.02em}
.banner.demo{background:#5b4a00}
main{max-width:1280px;margin:0 auto;padding:24px}
h1{font-size:24px;margin:8px 0 4px}h2{font-size:18px;margin:32px 0 8px;padding-top:8px;border-top:1px solid var(--line)}h3{font-size:15px;margin:20px 0 6px}
.meta{color:var(--muted);font-size:13px}.muted{color:var(--muted);font-size:12px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;margin:16px 0}
.card{background:#fff;border:1px solid var(--line);border-radius:8px;padding:12px 14px}.card .n{font-size:26px;font-weight:700}.card .l{color:var(--muted);font-size:12.5px}
.card.crit .n{color:var(--crit)}.card.high .n{color:var(--high)}
.scroll{overflow-x:auto;background:#fff;border:1px solid var(--line);border-radius:8px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)}
th{background:#fafbfc;font-weight:600;font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.03em;position:sticky;top:0}
tr:last-child td{border-bottom:none}
td b{white-space:nowrap}
.tier{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600;color:#fff}
.tier.critical{background:var(--crit)}.tier.high{background:var(--high)}.tier.medium{background:var(--med)}.tier.low{background:var(--low)}
.live{font-weight:600}.live.live{color:var(--crit)}.live.possibly_live{color:var(--high)}.live.not_live{color:var(--muted)}
.pill{display:inline-block;margin-top:4px;padding:1px 7px;border:1px solid var(--med);color:var(--med);border-radius:10px;font-size:11.5px}
.q{margin-top:6px;padding:4px 8px;background:#f3f5f8;border-left:3px solid #9aa6b5;font-size:12.5px}.q.exc{border-left-color:var(--med)}
.tag{font-family:ui-monospace,Menlo,monospace;font-size:11.5px;color:var(--muted);margin-right:4px}
.cell{font-weight:700}.cell.lo{color:var(--crit)}.cell.hi{color:var(--ok)}
.note{background:#fff;border:1px solid var(--line);border-left:4px solid var(--low);border-radius:6px;padding:10px 14px;margin:12px 0}
.warn{border-left-color:var(--high)}
code{font-family:ui-monospace,Menlo,monospace;font-size:12px;background:#eef1f5;padding:1px 4px;border-radius:3px}
ul{margin:6px 0 6px 20px;padding:0}
@media print{.banner{position:static}.scroll{overflow:visible;border:none}th{position:static}body{background:#fff}}
</style></head><body>
<div class="banner${auth.demo ? ' demo' : ''}">${esc(b)}</div>
<main>
<h1>Historical consistency audit of marketing compliance decisions</h1>
<div class="meta">${auth.demo ? 'Demo run on synthetic data' : `Directed by ${esc(auth.counsel)} · Matter ${esc(auth.matter)}`}${auth.requestedBy ? ` · Requested by ${esc(auth.requestedBy)}` : ''}
 · Live status as of ${esc(r.config.asOf)} · Decisions ${esc(r.overview.dateRange?.join(' to ') ?? '')} · Reference data <code>${esc(r.reference.version)}</code></div>

<div class="cards">
<div class="card crit"><div class="n">${c.critical}</div><div class="l">Critical: approved with a hard-rule failure and live or possibly live</div></div>
<div class="card high"><div class="n">${c.hardRuleApprovalsOpen}</div><div class="l">Approved despite a hard-rule failure (open)</div></div>
<div class="card"><div class="n">${c.approvedAgainstPattern}</div><div class="l">Approved against the team's own pattern</div></div>
<div class="card"><div class="n">${c.rejectedAgainstPattern}</div><div class="l">Rejected against the team's pattern</div></div>
<div class="card"><div class="n">${c.documentedExceptions}</div><div class="l">Flags with a documented exception to verify</div></div>
<div class="card"><div class="n">${c.notAssessedApprovals}</div><div class="l">Approved items the audit could not check</div></div>
<div class="card"><div class="n">${c.decided.toLocaleString('en-US')}</div><div class="l">Decided items of ${c.items.toLocaleString('en-US')} imported</div></div>
<div class="card"><div class="n">${c.dataWarnings.toLocaleString('en-US')}</div><div class="l">Data-quality warnings (plus ${(c.dataIssues - c.dataWarnings).toLocaleString('en-US')} recorded assumptions)</div></div>
</div>

<div class="note warn"><b>How to read this.</b> Every flag is a <i>possible</i> inconsistency for a person to review, not a finding of a violation.
Hard-rule flags come from deterministic checks of the decided copy against the rules, rate sheet and disclosures in effect on the decision date.
Pattern flags mean a decision was very unlikely (below ${pct(r.config.alpha)}) compared with how the team decided similar items, and are only raised with at least ${r.config.minSupport} comparable cases.
Documented exceptions are shown for verification, never silently cleared. Privilege protects this analysis; it does not change what must be fixed. Live items should be remediated as counsel directs.</div>

<h2>Needs attention now: live or possibly live (${urgent.length})</h2>
${table(flagHead, urgent.map(flagRow))}

<h2>All other flags (${rest.length})</h2>
${table(flagHead, rest.map(flagRow))}

<h2>Approved items the audit could not check (${r.notAssessedApprovals.length})</h2>
<p class="muted">Missing copy, decision date, segment or reference data. These were not assessed and need manual review; they are not treated as passing.${r.notAssessedApprovals.length > 100 ? ' First 100 shown; full list in approved-not-assessed.csv.' : ''}</p>
${table(['Item', 'Decision date', 'Reviewer', 'Live', 'Why not assessed'], notAssessedRows)}

<h2>Top rejection and revision reasons</h2>
<p class="muted">From reviewer feedback (tracker notes and compliance emails), sorted into the fixed reason list with a verbatim quote for every label. ${r.reasons.itemsWithFeedback} items have categorized feedback.
"Copy check agrees": for rejected items whose decision feedback (single-round items, or the final compliance email) cites the reason, how often the deterministic check found the same problem in the decided copy.</p>
${table(['Reason', 'Kind', 'Items', 'Rejected', 'Approved after revision', 'Share of items with feedback', 'Copy check agrees'],
  r.reasons.rows.map((x) => [`${esc(x.title)}<div class="muted">${esc(x.reasonId)}${x.llmLabels ? ` · ${x.llmLabels} added by local model` : ''}</div>`, esc(x.kind), String(x.items), String(x.rejectedItems), String(x.approvedAfterRevision), pct(x.shareOfItemsWithFeedback),
    x.corroborationBase ? `${pct(x.corroborationRate)} <span class="muted">(${x.corroborated}/${x.corroborationBase})</span>` : '<span class="muted">-</span>']))}

<h3>Acceptance reasons</h3>
${table(['Reason', 'Approved items', 'Share of approvals'], r.reasons.acceptance.map((x) => [`${esc(x.title)}<div class="muted">${esc(x.reasonId)}</div>`, String(x.approvedItems), pct(x.shareOfApprovals)]))}
<h3>Hard criteria among approved items (when triggered)</h3>
${table(['Criterion', 'Approved items where triggered', 'Passed', 'Pass rate'], r.reasons.criteriaSatisfied.map((x) => [`${esc(x.title)}<div class="muted">${esc(x.criterionId)}</div>`, String(x.approvedItemsTriggered), String(x.passed), pct(x.passRate)]))}

<h2>Judgment probability matrix</h2>
<p class="muted">Approval rate when each judgment feature is present, among items that passed every hard criterion (${r.judgmentModel.eligible} items). 95% Wilson intervals; small cells have wide intervals and are not used to flag.</p>
${table(matrixHead, matrixRows)}
<h3>What moves the odds of approval (all eligible items)</h3>
<p class="muted">L2-regularized logistic regression. Odds multiplier below 1 means the feature makes approval less likely, holding the others fixed. Base approval rate ${pct(r.judgmentModel.baseApprovalRate)}.</p>
${table(['Feature', 'Odds multiplier'], r.judgmentModel.coefficients.filter((x) => x.feature.startsWith('J-')).map((x) => [`${esc(ftitle.get(x.feature) ?? x.feature)}<div class="muted">${esc(x.feature)}</div>`, x.oddsMultiplier.toFixed(2)]))}

<h2>Reviewer consistency</h2>
<p class="muted">Each reviewer compared with the rest of the team (two-proportion z-test, |z| ≥ ${r.config.reviewerZ}, at least ${r.config.reviewerMinN} cases each side).</p>
${table(['Reviewer', 'Decided', 'Approval rate', 'Approvals with hard-rule failure', 'Team rate', 'Outlier', 'Pattern flags'],
  r.reviewers.summary.map((x) => [esc(x.reviewer), String(x.decided), pct(x.approvalRate), `${x.hardFailApprovals}/${x.hardAssessedApprovals} (${pct(x.hardFailApprovalRate)})`, pct(x.teamHardFailApprovalRate), x.hardFailOutlier ? `<b>Yes</b> <span class="muted">z=${x.hardFailZ}</span>` : `<span class="muted">No (z=${x.hardFailZ})</span>`, String(x.judgmentFlags)]))}
<h3>Notably looser or stricter on a judgment feature</h3>
${table(['Reviewer', 'Feature', 'Reviewer approvals', 'Rest of team', 'z', 'Finding'],
  reviewerNotable.map((x) => [esc(x.reviewer), esc(ftitle.get(x.feature) ?? x.feature), `${x.approvals}/${x.n} (${pct(x.rate)})`, `${pct(x.othersRate)} of ${x.othersN}`, String(x.z), `<b>${esc(x.finding)}</b>`]))}

<h2>Suggested rule changes (for a compliance lead to accept or reject)</h2>
${table(['Type', 'Target', 'Evidence', 'Suggestion'], r.suggestions.map((s) => [esc(label(s.type)), esc(s.target), esc(s.evidence), esc(s.suggestion)]))}

<h2>Reason categorization: human verification</h2>
${ver.provided
    ? `<p>${ver.judged} sampled labels checked by a person: ${ver.correct} correct, precision ${pct(ver.precision)} (95% CI ${pct(ver.ci?.[0])}-${pct(ver.ci?.[1])}). Labels judged incorrect are excluded from the counts above.${ver.unmatched ? ` ${ver.unmatched} verified rows did not match a current label.` : ''}</p>
       ${table(['Reason', 'Checked', 'Correct', 'Precision', '95% CI'], ver.byReason.map((x) => [esc(x.reasonId), String(x.judged), String(x.correct), pct(x.precision), `${pct(x.ci[0])}-${pct(x.ci[1])}`]))}`
    : `<div class="note warn">The reason categorization has <b>not yet been checked by a person</b>. Export a sample with <code>cli sample</code>, mark each row correct or incorrect, and re-run with <code>--verification</code> before relying on the reason counts.</div>`}
<p class="muted">Local model: ${r.llm.provider === 'none' ? 'off (deterministic patterns only).' : `${esc(r.llm.provider)} ${esc(r.llm.model ?? '')}: ${r.llm.stats?.accepted ?? 0} labels added; ${(r.llm.stats?.discardedQuoteNotFound ?? 0)} discarded because the quote was not in the source; ${(r.llm.stats?.discardedUnknownReason ?? 0)} discarded for an unknown or inapplicable reason ID; ${(r.llm.stats?.discardedDuplicate ?? 0)} duplicates of existing labels; ${(r.llm.stats?.malformedResponses ?? 0)} unreadable answers (no labels added for those items).`}</p>

<h2>Data quality</h2>
${table(['Issue', 'Type', 'Count'], [...issueCounts.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [esc(label(k)), INFO_ISSUE_CODES.has(k) ? '<span class="muted">assumption recorded</span>' : '<b>warning</b>', String(v)]))}
<p class="muted">${r.unlinkedEmails.length} email(s) had no tracker ID and were not used; link them in the manual-links file to include their feedback. Full list in data-quality.csv.</p>

<h2>Dataset overview</h2>
${table(['', 'Value'], [
    ['Items imported', String(r.overview.items)],
    ['By decision', esc(Object.entries(r.overview.byDecision).map(([k, v]) => `${label(k)} ${v}`).join(' · '))],
    ['By product', esc(Object.entries(r.overview.byProduct).map(([k, v]) => `${label(k)} ${v}`).join(' · '))],
    ['By channel', esc(Object.entries(r.overview.byChannel).map(([k, v]) => `${label(k)} ${v}`).join(' · '))],
    ['Median turnaround (days, submission to decision)', String(r.overview.medianTurnaroundDays ?? '-')],
    ['Mean review rounds', String(r.overview.meanRounds ?? '-')],
  ])}

<h2>Method and limitations</h2>
<ul>
<li><b>Hard criteria are all-or-nothing.</b> One failed criterion makes an approval inconsistent, however many others pass. They are checked deterministically, with the rules, rate sheet and disclosure versions in effect on each decision date.</li>
<li><b>Judgment calls are modelled, not ruled.</b> The model only sees items that passed every hard criterion and has no reviewer input, so it represents the team's norm. Scores are out-of-fold (${r.judgmentModel.folds}-fold): no item is scored by a model trained on itself.</li>
<li><b>Missing information never passes.</b> Items without copy, dates or segment are listed as not assessed.</li>
<li><b>Text only.</b> The audit reads copy text. It cannot judge layout, font size, imagery, targeting or overall impression; those need a person.</li>
<li><b>Past decisions are not ground truth.</b> A flag means "inconsistent with the rules or the team's pattern", which may also reveal a rule that should change.</li>
<li><b>Reason labels</b> come from fixed patterns${r.llm.provider === 'none' ? '' : ' plus a local model whose labels must quote the source verbatim'}; their accuracy is measured by human verification, not assumed.</li>
</ul>

<h2>Reproducibility</h2>
<p class="muted">Inputs digest <code>${esc(r.inputsDigest)}</code> · Reference <code>${esc(r.reference.sha256.slice(0, 16))}</code> · alpha ${r.config.alpha}, min support ${r.config.minSupport}, folds ${r.config.folds}, L2 ${r.config.l2}.
Re-running with the same inputs, reference data and configuration reproduces this report exactly. See manifest.json.</p>
</main>
<div class="banner${auth.demo ? ' demo' : ''}">${esc(b)}</div>
</body></html>
`;
}
