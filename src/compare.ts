import { variants } from './checkout.ts';
import type { Variant } from './checkout.ts';
import type { Run } from './browser.ts';
import { actionNames, contract, scenarioFingerprint, observationSteps, isReceipt, receiptExpectation } from './spec.ts';
import type { Action, Plan, Risk, Scenario } from './spec.ts';

type State = 'pass' | 'assertion-failure' | 'infrastructure-failure' | 'inconclusive';
const controls = (scenario: Scenario) => scenario.steps.filter(step => actionNames.includes(step as Action)).join('/');
export const risks = Object.keys(contract) as Risk[];

export function classify(run: Run | undefined, scenario: Scenario): State {
  if (!run || !Array.isArray(run.trace) || !run.trace.length || run.trace.some(step => !step)) return 'inconclusive';
  if (run.trace.some(step => step.outcome === 'error')) return 'infrastructure-failure';
  let capturedReceipt: string | undefined;
  for (const [i, evidence] of run.trace.entries()) {
    if (!evidence) return 'inconclusive';
    const {step, outcome, expected, observed} = evidence;
    if (step !== scenario.steps[i] || typeof expected !== 'string' || typeof observed !== 'string') return 'inconclusive';
    const capture = step === 'captureReceipt';
    const compareReceipt = step === 'sameReceipt';
    const matches = capture ? isReceipt(observed) : expected === observed;
    if (outcome !== (matches ? 'pass' : 'fail')) return 'inconclusive';
    const observation = observationSteps.includes(step);
    if (step === 'reload' && expected !== 'page reloaded') return 'inconclusive';
    if (step !== 'reload' && actionNames.includes(step as Action) && expected !== 'control available') return 'inconclusive';
    if (capture && expected !== receiptExpectation) return 'inconclusive';
    if (compareReceipt && expected !== capturedReceipt) return 'inconclusive';
    if (observation && expected !== step.split(':')[1]) return 'inconclusive';
    if (outcome === 'fail') {
      const assertion = observation || capture || compareReceipt;
      return assertion && i === run.trace.length - 1 ? 'assertion-failure' : 'inconclusive';
    }
    if (capture) capturedReceipt = observed;
  }
  return run.trace.length === scenario.steps.length ? 'pass' : 'inconclusive';
}

function collectEvidence(plan: Plan | undefined, runs: Run[], targets: Variant[]) {
  const scenarios = plan?.scenarios ?? [];
  let missingRuns = 0, duplicateRuns = 0, malformed = 0, interrupted = 0;
  const states = new Map<string, State>();
  const key = (variant: Variant, scenario: Scenario) => `${variant}/${scenario.id}`;
  for (const variant of targets) for (const scenario of scenarios) {
    const found = runs.filter(run => run.variant === variant && run.id === scenario.id);
    const state = found.length === 1 ? classify(found[0], scenario) : 'inconclusive';
    states.set(key(variant, scenario), state);
    if (!found.length) missingRuns++;
    else if (found.length > 1) duplicateRuns += found.length - 1;
    else if (state === 'inconclusive') malformed++;
    else if (state === 'infrastructure-failure') interrupted++;
  }
  const get = (variant: Variant, scenario: Scenario) => states.get(key(variant, scenario));
  const unexpected = runs.filter(run => !targets.includes(run.variant) || !scenarios.some(row => row.id === run.id));
  const failures = [...states.values()].filter(state => state === 'assertion-failure').length;
  const passed = [...states.values()].filter(state => state === 'pass').length;
  const infrastructure = missingRuns + duplicateRuns + malformed + interrupted + unexpected.length;
  const reasons: string[] = [];
  if (interrupted) reasons.push(`${interrupted} browser execution(s) ended with an infrastructure error.`);
  if (missingRuns) reasons.push(`${missingRuns} expected browser execution(s) are missing.`);
  if (duplicateRuns) reasons.push(`${duplicateRuns} duplicate browser execution record(s).`);
  if (malformed) reasons.push(`${malformed} browser execution(s) have incomplete or invalid trace evidence.`);
  for (const run of unexpected) reasons.push(`Unexpected browser execution for ${run.variant} / ${run.id}.`);
  return {
    get, reasons, failures, passed, infrastructure, interrupted, missingRuns, malformed, duplicateRuns,
    unexpectedRuns:unexpected.length, expectedRuns:scenarios.length * targets.length,
    uniqueExecutions:states.size - missingRuns,
  };
}

export function assess(plan: Plan | undefined, claims: Record<string, Risk[]>, runs: Run[], issues: string[] = []) {
  const scenarios = plan?.scenarios ?? [];
  const {get, reasons:evidenceIssues, failures:_, passed:__, ...evidence} = collectEvidence(plan, runs, variants);
  const covered = risks.filter(risk => scenarios.some(row => get('healthy', row) === 'pass' && claims[row.id]?.includes(risk)));
  const mutants = variants.filter(variant => variant !== 'healthy').map(variant => {
    const paired = scenarios.filter(row => get('healthy', row) === 'pass');
    const killedBy = paired.filter(row => get(variant, row) === 'assertion-failure').map(row => row.id);
    const complete = paired.length > 0 && paired.length === scenarios.length && paired.every(row => get(variant, row) !== 'inconclusive' && get(variant, row) !== 'infrastructure-failure');
    return {variant, killedBy, result: killedBy.length ? 'detected' : complete ? 'missed' : 'inconclusive'};
  });
  const detected = mutants.filter(row => row.result === 'detected').map(row => row.variant);
  const missed = mutants.filter(row => row.result === 'missed').map(row => row.variant);
  const inconclusive = mutants.filter(row => row.result === 'inconclusive').map(row => row.variant);
  const falsePositive = scenarios.filter(row => get('healthy', row) === 'assertion-failure').length;
  const healthyPassed = scenarios.filter(row => get('healthy', row) === 'pass').length;
  const reasons = [...issues, ...evidenceIssues];
  if (!scenarios.length && !issues.length) reasons.push('No validated plan.');
  const evidenceStatus = !scenarios.length ? 'invalid' : evidence.infrastructure || issues.length ? 'inconclusive' : 'measured';
  if (falsePositive) reasons.push(`${falsePositive} healthy assertions failed.`);
  if (missed.length) reasons.push(`${missed.length} seed(s) escaped this suite.`);
  if (inconclusive.length) reasons.push(`${inconclusive.length} seed(s) could not be evaluated.`);
  for (const risk of risks.filter(risk => !covered.includes(risk))) reasons.push(`${risk} has no passing behavioral proof.`);
  return {
    scenarios: new Set(scenarios.map(scenarioFingerprint)).size, steps: scenarios.reduce((sum, row) => sum + row.steps.length, 0),
    executions:runs.length, falsePositive, healthyPassed, healthyExpected:scenarios.length,
    healthyMeasured:healthyPassed + falsePositive, ...evidence,
    covered, riskWeight: covered.reduce((sum, risk) => sum + contract[risk].weight, 0),
    totalRisk: risks.reduce((sum, risk) => sum + contract[risk].weight, 0), inputIssues:issues.length,
    detected, missed, inconclusive, mutants, mutationDenominator: mutants.length,
    evidenceStatus, status:evidenceStatus !== 'measured' ? 'unknown' : reasons.length ? 'inadequate' : 'adequate', reasons,
  } as const;
}

export function assessBuild(target: Variant, plan: Plan | undefined, runs: Run[], issues: string[] = []) {
  const {get, reasons:evidenceIssues, ...evidence} = collectEvidence(plan, runs.filter(run => run.variant === target), [target]);
  const reasons = [...issues, ...evidenceIssues];
  const failedScenarios = (plan?.scenarios ?? []).filter(row => get(target, row) === 'assertion-failure').map(row => row.id);
  const evidenceStatus = !evidence.expectedRuns ? 'invalid'
    : issues.length || evidence.infrastructure ? 'inconclusive' : 'measured';
  if (evidenceStatus === 'invalid' && !issues.length) reasons.push('No validated build test plan.');
  if (failedScenarios.length) reasons.push(`Observed assertion failures: ${failedScenarios.join(', ')}.`);
  const status = failedScenarios.length ? 'functional-defect' : evidenceStatus === 'measured' ? 'required-assertions-passed' : evidenceStatus;
  return {
    target, status, evidenceStatus, ...evidence, failedScenarios, reasons,
  } as const;
}

export function reviewGate(build: ReturnType<typeof assessBuild>, suite: ReturnType<typeof assess>, control?: ReturnType<typeof assess>) {
  const reasons: string[] = [];
  if (build.status !== 'required-assertions-passed' || build.evidenceStatus !== 'measured') {
    reasons.push(`Build checks: ${build.status} (${build.evidenceStatus} evidence).`);
  }
  if (suite.status !== 'adequate') reasons.push(`Test suite quality: ${suite.status}.`);
  if (control && (control.evidenceStatus !== 'measured' || control.falsePositive)) {
    reasons.push('The manual benchmark control has invalid, incomplete or failing healthy evidence.');
  }
  return {
    status:reasons.length ? 'BLOCKED' : 'READY FOR HUMAN REVIEW', reasons,
  } as const;
}

export function evaluateSuite(target: Variant, plan: Plan | undefined, claims: Record<string, Risk[]>, runs: Run[],
  issues: string[] = [], control?: ReturnType<typeof assess>) {
  const metrics = assess(plan, claims, runs, issues);
  const build = assessBuild(target, plan, runs, issues);
  return {plan, runs, metrics, build, gate:reviewGate(build, metrics, control)};
}

export function compare(baseline: ReturnType<typeof assess>, candidate: ReturnType<typeof assess>, manual?: Plan, proposed?: Plan) {
  const scored = [baseline, candidate].every(suite => suite.evidenceStatus === 'measured'
    && suite.falsePositive === 0 && suite.inconclusive.length === 0);
  const manualActions = new Set(manual?.scenarios.map(controls));
  return {
    comparable: scored,
    baselineOnly: scored ? baseline.detected.filter(variant => !candidate.detected.includes(variant)) : null,
    candidateOnly: scored ? candidate.detected.filter(variant => !baseline.detected.includes(variant)) : null,
    deltaKills: scored ? candidate.detected.length - baseline.detected.length : null,
    candidatePathsAbsentFromBaseline: proposed ? proposed.scenarios.filter(row => !manualActions.has(controls(row))).length : null,
  };
}
