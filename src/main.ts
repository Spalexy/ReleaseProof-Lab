import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { baseline, replay } from '../fixtures/replay.ts';
import { execute } from './browser.ts';
import { variants } from './checkout.ts';
import type { Variant } from './checkout.ts';
import { compare, evaluateSuite } from './compare.ts';
import { reserveRun, saveRun } from './history.ts';
import { model, requestPlan } from './planner.ts';
import { hashJson, provenance, reportVersion } from './provenance.ts';
import { render } from './report.ts';
import type { Report } from './report.ts';
import { validate } from './validate.ts';

const args = process.argv.slice(2);
const live = args.includes('--live');
const medium = args.includes('--medium');
const buildOption = args.indexOf('--build');
const target = (buildOption === -1 ? 'healthy' : args[buildOption + 1]) as Variant;
const options = args.filter((_, i) => buildOption === -1 || (i !== buildOption && i !== buildOption + 1));
if (options.some(arg => !['--live', '--medium'].includes(arg)) || (medium && !live) || !variants.includes(target)) {
  console.error(`Usage: npm run demo -- [--live [--medium]] [--build <${variants.join('|')}>]`);
  process.exit(2);
}
const mode = live ? 'live' : 'replay';
const effort = medium ? 'medium' : 'low';
const output = join('artifacts/local', mode);
const reservation = await reserveRun();

let stage = '';
const start = performance.now();
function print(message: string) {
  console.error(`[${Math.floor((performance.now() - start) / 1000)}s] ${message}`);
}
const heartbeat = setInterval(() => print(stage), 5000);
heartbeat.unref();
function progress(message: string) {
  stage = message;
  print(message);
  heartbeat.refresh();
}

progress('ReleaseProof · Validating the precommitted manual baseline');
const manual = validate(baseline);
let proposed: ReturnType<typeof validate>;
const source = live ? `Codex CLI · requested ${model} / ${effort}` : 'Authored offline replay';
if (live) {
  try {
    progress('Waiting for one autonomous test plan from Codex CLI');
    const input = await requestPlan(effort, progress);
    progress('Validating allowed actions, observations and business preconditions');
    // Provider output can contain arbitrary text. Store only validated steps and local identifiers.
    proposed = validate(input, {localIds:true});
  } catch {
    proposed = {issues:['Live planner could not return a usable structured plan.'], claims:{}};
  }
} else {
  progress('Validating the authored offline replay');
  proposed = validate(replay);
}

const suites = [];
if (manual.plan) suites.push({name:'baseline', scenarios:manual.plan.scenarios});
if (proposed.plan) suites.push({name:'candidate', scenarios:proposed.plan.scenarios});
let execution: Awaited<ReturnType<typeof execute>> = {browser:'unavailable', runs:{}, errors:[]};
const browserIssues: string[] = [];
if (suites.length) {
  progress(proposed.plan ? 'Plan accepted. Starting Chromium' : 'Candidate plan rejected. Starting the manual benchmark');
  try {
    execution = await execute(suites, progress);
    // Browser exceptions can contain paths and environment details.
    for (const error of execution.errors) {
      if (error.startsWith('Closing Chromium')) browserIssues.push('Chromium cleanup failed.');
      else if (error.startsWith('Closing the sandbox server')) browserIssues.push('Synthetic server cleanup failed.');
      else browserIssues.push('Chromium benchmark stopped before cleanup.');
    }
  } catch {
    browserIssues.push('The synthetic benchmark could not start.');
  }
}
for (const issue of browserIssues) console.error(issue);
function evidence(suite: string) {
  return (execution.runs[suite] ?? []).map(run => ({
    ...run, trace:run.trace.map(step => step.outcome === 'error'
      ? {...step, observed:'Browser infrastructure error. See the failed execution stage.'} : step),
  }));
}
const base = evaluateSuite(target, manual.plan, manual.claims, evidence('baseline'), manual.issues.concat(browserIssues));
const candidate = evaluateSuite(target, proposed.plan, proposed.claims, evidence('candidate'),
  proposed.issues.concat(browserIssues), base.metrics);
const report: Report = {
  schemaVersion:reportVersion, runId:reservation.runId, generatedAt:reservation.generatedAt,
  provenance:await provenance(mode, live ? {model, effort} : null, proposed.plan ? hashJson(proposed.plan) : null),
  browser:execution.browser, platform:`${process.platform}/${process.arch}`,
  baseline:{source:'Fixed manual baseline', ...base}, candidate:{source, ...candidate},
  comparison:compare(base.metrics, candidate.metrics, manual.plan, proposed.plan),
};
progress('Saving the immutable run and updating the latest reports');
const reports = await saveRun(reservation, report, render(report));
await mkdir(output, {recursive:true});
for (const [ext, contents] of Object.entries(reports)) {
  const pending = join(output, `.${reservation.runId}.${ext}.pending`);
  await writeFile(pending, contents, {flag:'wx', mode:0o600});
  await rename(pending, join(output, `report.${ext}`));
}
clearInterval(heartbeat);
print('Reports saved');
console.table(Object.fromEntries(Object.entries({baseline:base, candidate}).map(([label, suite]) => {
  const {build, metrics, gate} = suite;
  return [label, {
    build:build.status, buildEvidence:build.evidenceStatus, suite:metrics.status, suiteEvidence:metrics.evidenceStatus,
    scenarios:metrics.scenarios, executions:`${metrics.executions}/${metrics.expectedRuns}`, uniqueExecutions:metrics.uniqueExecutions,
    mutation:`${metrics.detected.length}/${metrics.mutationDenominator}`, risk:`${metrics.riskWeight}/${metrics.totalRisk}`,
    falsePositive:`${metrics.falsePositive}/${metrics.healthyMeasured}`, infrastructure:metrics.infrastructure, gate:gate.status,
  }];
})));
for (const [label, suite] of Object.entries({Baseline:base, Candidate:candidate})) {
  for (const reason of suite.build.reasons) console.log(`${label} build: ${reason}`);
  for (const reason of suite.metrics.reasons) console.log(`${label} suite: ${reason}`);
  for (const reason of suite.gate.reasons) console.log(`${label} gate: ${reason}`);
  console.log(`${label} seeds · detected: ${suite.metrics.detected.join(', ') || 'none'} · missed: ${suite.metrics.missed.join(', ') || 'none'} · inconclusive: ${suite.metrics.inconclusive.join(', ') || 'none'}`);
}
console.log(`Run: ${report.runId} · ${report.generatedAt} · synthetic build ${target}`);
console.log(`Evidence: ${reservation.path}/report.html and report.json`);
console.log(`Latest: ${output}/report.html and report.json`);
if (candidate.gate.status === 'BLOCKED') process.exitCode = 1;
