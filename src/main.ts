import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { adversarial, replay } from '../fixtures/replay.ts';
import { execute } from './browser.ts';
import type { Result } from './browser.ts';
import { evaluate } from './gate.ts';
import { livePlan, liveTriage, model, promptVersion, triagePromptVersion } from './live.ts';
import { render } from './report.ts';
import type { Report } from './report.ts';
import { replayTriage } from './triage.ts';
import { validate } from './validate.ts';

const args = process.argv.slice(2);
const live = args.includes('--live');
const snapshot = args.includes('--snapshot');
const useLiveTriage = args.includes('--live-triage');
if (args.some(arg => !['--live', '--snapshot', '--live-triage'].includes(arg))
  || (snapshot && live) || (useLiveTriage && !live)) {
  throw new Error('Usage: npm run demo -- [--snapshot | --live [--live-triage]]');
}
const output = snapshot ? 'artifacts' : 'artifacts/local';
const checked = Object.entries(adversarial).map(([name, value]) => {
  const result = validate(value);
  return { name, blocked: evaluate(result.plan, [], result.issues).decisions.every(d => d.status === 'BLOCKED')
    && result.plan === undefined, issues: result.issues };
});

let validated: ReturnType<typeof validate>;
let source = 'Authored offline replay';
try {
  const candidate = live ? await livePlan() : replay;
  if (live) source = `Codex CLI response · requested ${model} / low`;
  validated = validate(candidate);
} catch (error) {
  source = `Codex CLI unavailable · requested ${model} / low`;
  validated = { issues: [error instanceof Error ? error.message : String(error)] };
}

let results: Result[] = [];
let browser = 'not launched';
if (validated.plan) {
  try {
    ({ results, browser } = await execute(validated.plan.scenarios));
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Unknown error';
    validated.issues.push(`Browser execution failed (${name}). See terminal diagnostics.`);
    console.error(error);
  }
}
const assessment = evaluate(validated.plan, results, validated.issues);
let triage = live ? [] : replayTriage(assessment.findings);
let triageSource = live ? 'No AI triage requested' : 'Authored hypotheses matched to observed evidence';
if (useLiveTriage && assessment.findings.length) {
  try {
    triage = await liveTriage(assessment.findings);
    triageSource = `Codex CLI response · requested ${model} / low · ${triagePromptVersion}`;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    triageSource = `Live triage rejected or unavailable · ${reason}`;
    console.error(reason);
    process.exitCode = 1;
  }
}
const report: Report = {
  generatedAt: new Date().toISOString(), version: promptVersion, platform: `${process.platform}/${process.arch}`,
  browser, source, triageSource, adversarial: checked, triage, plan: validated.plan, assessment, results,
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
await writeFile(join(output, 'report.html'), render(report));
console.log(source);
console.table(assessment.metrics);
for (const decision of assessment.decisions) console.log(`${decision.variant}: ${decision.status}`);
for (const issue of assessment.runtimeIssues) console.error(issue);
console.log(`Evidence: ${output}/report.html and ${output}/report.json`);
if (assessment.decisions[0].status !== 'READY FOR HUMAN REVIEW'
  || assessment.decisions.slice(1).some(row => row.status !== 'BLOCKED')
  || checked.some(row => !row.blocked)) process.exitCode = 1;
