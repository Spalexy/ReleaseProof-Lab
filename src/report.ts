import { seeds, variants } from './checkout.ts';
import { budget, contract } from './spec.ts';
import type { Run } from './browser.ts';
import type { assess, compare } from './compare.ts';
import { classify } from './compare.ts';
import type { Plan } from './spec.ts';

type Suite = {source: string; plan?: Plan; runs: Run[]; metrics: ReturnType<typeof assess>};
export type Report = {
  version: string; generatedAt: string; mode: 'live' | 'replay' | 'repair' | 'repair-followup'; browser: string; platform: string;
  baseline: Suite; candidate: Suite; comparison: ReturnType<typeof compare>; browserError?: string; rejectedPlan?: unknown;
  repairOf?: {report: string; sha256: string; validationIssues: string[]};
};
const safe = (value: string | number) => String(value).replace(/[&<>"']/g, symbol =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[symbol] ?? symbol));

export function render(report: Report) {
  const suites = [report.baseline, report.candidate];
  const { comparison: c } = report;
  const an = (suite: Suite) => suite.metrics;
  const row = (label: string, val: (suite: Suite) => string | number) =>
    `<tr><th scope="row">${safe(label)}</th>${suites.map(suite => `<td>${safe(val(suite))}</td>`).join('')}</tr>`;
  const mutants = Object.entries(seeds).map(([id, label]) => row(label, suite => {
    const mutant = an(suite).mutants.find(item => item.variant === id);
    return mutant ? `${mutant.result}${mutant.killedBy.length ? ' · ' + mutant.killedBy.join(', ') : ''}` : 'inconclusive';
  })).join('');
  const steps = (suite: Suite) => (suite.plan?.scenarios ?? []).map(scenario => {
    const runs = suite.runs.filter(run => run.id === scenario.id);
    const evidence = variants.map(variant => {
      const found = runs.filter(run => run.variant === variant);
      if (found.length !== 1) return `<li>${safe(variant)} · inconclusive · ${found.length ? 'duplicate executions' : 'missing execution'}</li>`;
      const run = found[0];
      const state = classify(run, scenario);
      if (state === 'pass') return `<li>${safe(variant)} · ${run.trace.length} observed steps passed</li>`;
      const details = Array.isArray(run.trace) ? run.trace.filter(item => item && item.outcome !== 'pass').map(item =>
        ` · ${safe(item.step)}: expected ${safe(item.expected)}, observed ${safe(item.observed)}`).join('') : '';
      return `<li><strong>${safe(variant)}</strong> · ${state}${details || ' · incomplete or invalid trace'}</li>`;
    }).join('');
    return `<details><summary>${safe(scenario.id)}</summary><p>${safe(scenario.steps.join(' → '))}</p><ul>${evidence}</ul></details>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ReleaseProof Lab · Suite comparison</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#edf3ee;color:#16382f;font:16px/1.5 system-ui}
  header{background:#153e34;color:white;padding:36px 24px}header>div,main{max-width:1020px;margin:auto}
  main{padding:0 24px 32px}h1,h2{font-family:Georgia,serif}h1{font-size:clamp(2rem,6vw,4rem);line-height:1.05;margin:12px 0}
  section{margin:28px 0}.card,details{background:white;border:1px solid #cadcd1;border-radius:12px;padding:14px;margin:8px 0}
  .tables{overflow:auto;background:white;border-radius:12px;border:1px solid #cadcd1}table{width:100%;border-collapse:collapse;min-width:460px}
  th,td{text-align:left;padding:10px;border-bottom:1px solid #dce7df;vertical-align:top}
  summary{cursor:pointer;font-weight:650}p,li{overflow-wrap:anywhere}
  </style></head><body><header><div><strong>ReleaseProof Lab</strong><h1>Which suite catches the regressions?</h1>
  <p>${safe(report.candidate.source)} · ${safe(report.platform)} · Chromium ${safe(report.browser)}</p></div></header>
  <main><section><h2>Suite quality</h2><p>Shared budget: ${budget.scenarios} scenarios, ${budget.stepsPerScenario} steps per scenario, ${budget.totalSteps} total steps.
  Mutation score uses all eight seeded variants as denominator.</p><div class="tables"><table>
  <thead><tr><th>Measure</th><th>Manual baseline</th><th>Candidate</th></tr></thead><tbody>
  ${row('Unique scenarios', s => an(s).scenarios)}${row('Planned steps', s => an(s).steps)}
  ${row('Executions (observed / expected)', s => `${an(s).executions}/${an(s).expectedRuns}`)}
  ${row('Seeds detected', s => an(s).executions ? `${an(s).detected.length}/${an(s).mutationDenominator}` : 'Unmeasured')}
  ${row('Weighted risk verified', s => an(s).healthyRuns ? `${an(s).riskWeight}/${an(s).totalRisk} · ${an(s).covered.join(', ')}` : 'Unverified')}
  ${row('Healthy false positives', s => an(s).healthyRuns ? `${an(s).falsePositive}/${an(s).healthyRuns}` : 'Unmeasured')}
  ${row('Infrastructure issues', s => `${an(s).infrastructure} · ${an(s).interrupted} interrupted · ${an(s).missingRuns} missing · ${an(s).duplicateRuns} duplicate records · ${an(s).unexpectedRuns} unexpected · ${an(s).malformed} incomplete or invalid`)}
  </tbody></table></div><div class="card"><p>Candidate paths absent from baseline: ${c.candidatePathsAbsentFromBaseline ?? 'unavailable'}</p>
  <p>Delta: ${c.deltaKills ?? 'unavailable'} detected seeds. Baseline only: ${safe(c.baselineOnly?.join(', ') || (c.comparable ? 'none' : 'unavailable'))}.
  Candidate only: ${safe(c.candidateOnly?.join(', ') || (c.comparable ? 'none' : 'unavailable'))}.</p></div></section>
  <section><h2>Seed-by-seed comparison</h2><div class="tables"><table><thead><tr><th>Regression</th><th>Manual baseline</th><th>Candidate</th></tr></thead>
  <tbody>${mutants}</tbody></table></div></section>
  <section><h2>Human review readiness</h2>${suites.map(suite => `<article class="card"><strong>${safe(suite.source)} · ${an(suite).readiness}</strong>
  ${an(suite).reasons.length ? `<ul>${an(suite).reasons.map(reason => `<li>${safe(reason)}</li>`).join('')}</ul>`
    : '<p>Healthy browser evidence, four risk proofs and all seeded checks are available for sign-off.</p>'}</article>`).join('')}
  ${report.browserError ? `<p>${safe(report.browserError)}</p>` : ''}</section>
  <section><h2>Contract risks</h2><ul>${Object.entries(contract).map(([id, item]) =>
    `<li>${safe(id)} · ${safe(item.title)} · weight ${item.weight}</li>`).join('')}</ul></section>
  <section><h2>Scenario evidence</h2>${suites.map(suite => `<h3>${safe(suite.source)}</h3>${steps(suite)}`).join('')}</section>
  <footer>${safe(report.version)} · ${safe(report.generatedAt)} · synthetic mobile web · Pixel 7 viewport</footer></main></body></html>`;
}
