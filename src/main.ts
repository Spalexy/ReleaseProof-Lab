import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { baseline, replay } from '../fixtures/replay.ts';
import { execute } from './browser.ts';
import { assess, compare } from './compare.ts';
import { model, promptVersion, requestPlan } from './planner.ts';
import { render } from './report.ts';
import type { Report } from './report.ts';
import { validate } from './validate.ts';

const args = process.argv.slice(2);
const live = args.includes('--live');
const medium = args.includes('--medium');
const snapshot = args.includes('--snapshot');
if (args.some(arg => !['--live', '--medium', '--snapshot'].includes(arg))
  || (live && snapshot) || (medium && !live)) {
  throw new Error('Usage: npm run demo -- [--live [--medium] | --snapshot]');
}
const mode = live ? 'live' : 'replay';
const effort = medium ? 'medium' : 'low';
const output = snapshot ? 'artifacts' : join('artifacts/local', mode);
const stem = snapshot ? 'replay' : 'report';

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
if (!manual.plan) throw new Error(manual.issues.join(' '));
let proposed: ReturnType<typeof validate>;
let rejectedPlan: unknown;
let source = live ? `Codex CLI · requested ${model} / ${effort}` : 'Authored offline replay';
try {
  let input: unknown = replay;
  if (live) {
    progress('Waiting for one autonomous test plan from Codex CLI');
    input = await requestPlan(effort, progress);
  } else {
    progress('Loading authored offline replay');
  }
  progress('Validating allowed actions, observations and business preconditions');
  proposed = validate(input);
  if (live && !proposed.plan) rejectedPlan = input;
} catch (error) {
  source += ' · planner unavailable';
  proposed = {issues:[error instanceof Error ? error.message : String(error)], claims:{}, plan:undefined};
}
progress(proposed.plan ? 'Plan accepted. Starting Chromium' : 'Candidate plan rejected. Running baseline only.');
let execution: Awaited<ReturnType<typeof execute>> = {browser:'unavailable', runs:{}, errors:[]};
let browserError: string | undefined;
try {
  const suites = [{name:'baseline', scenarios:manual.plan.scenarios}];
  if (proposed.plan) suites.push({name:'candidate', scenarios:proposed.plan.scenarios});
  execution = await execute(suites, progress);
  if (execution.errors.length) browserError = execution.errors.join('\n');
} catch (error) {
  browserError = error instanceof Error ? error.message : String(error);
}
if (browserError) console.error(browserError);
const baselineRuns = execution.runs.baseline ?? [];
const candidateRuns = execution.runs.candidate ?? [];
const baseScore = assess(manual.plan, manual.claims, baselineRuns, browserError ? [browserError] : []);
const score = assess(proposed.plan, proposed.claims, candidateRuns, proposed.issues.concat(browserError ? [browserError] : []));
const report: Report = {
  version:promptVersion, mode, generatedAt:new Date().toISOString(), browser:execution.browser,
  platform:`${process.platform}/${process.arch}`, browserError,
  baseline:{source:'Fixed manual baseline', plan:manual.plan, runs:baselineRuns, metrics:baseScore},
  candidate:{source, plan:proposed.plan, runs:candidateRuns, metrics:score},
  comparison:compare(baseScore, score, manual.plan, proposed.plan), rejectedPlan,
};
progress('Writing HTML and JSON evidence');
await mkdir(output, {recursive:true});
await writeFile(join(output, stem + '.json'), JSON.stringify(report, null, 2) + '\n');
await writeFile(join(output, stem + '.html'), render(report));
clearInterval(heartbeat);
print('Reports saved');
console.table(suitesSummary());
console.log(`Evidence: ${output}/${stem}.html and ${output}/${stem}.json`);
if (baseScore.infrastructure || baseScore.falsePositive || score.readiness === 'BLOCKED') process.exitCode = 1;

function suitesSummary() {
  const entries = {baseline:baseScore, candidate:score};
  return Object.fromEntries(Object.entries(entries).map(([label, suite]) => [label, {
    scenarios:suite.scenarios, steps:suite.steps, executions:suite.executions,
    mutation:suite.executions ? `${suite.detected.length}/${suite.mutationDenominator}` : "unmeasured",
    risk:suite.healthyRuns ? `${suite.riskWeight}/${suite.totalRisk}` : "unverified",
    falsePositive:suite.falsePositive, interrupted:suite.interrupted, readiness:suite.readiness,
  }]));
}
