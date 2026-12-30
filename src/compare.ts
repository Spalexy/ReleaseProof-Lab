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

export function assess(plan: Plan | undefined, claims: Record<string, Risk[]>, runs: Run[], issues: string[] = []) {
  const scenarios = plan?.scenarios ?? [];
  let missingRuns = 0, duplicateRuns = 0, malformed = 0, interrupted = 0;
  const states = new Map<string, State>();
  const key = (variant: Variant, scenario: Scenario) => `${variant}/${scenario.id}`;
  for (const variant of variants) for (const scenario of scenarios) {
    const found = runs.filter(run => run.variant === variant && run.id === scenario.id);
    const state = found.length === 1 ? classify(found[0], scenario) : 'inconclusive';
    states.set(key(variant, scenario), state);
    if (!found.length) missingRuns++;
    else if (found.length > 1) duplicateRuns += found.length - 1;
    else if (state === 'inconclusive') malformed++;
    else if (state === 'infrastructure-failure') interrupted++;
  }
  const get = (variant: Variant, scenario: Scenario) => states.get(key(variant, scenario));
  const unexpected = runs.filter(run => !variants.includes(run.variant) || !scenarios.some(row => row.id === run.id));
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
  const expectedRuns = scenarios.length * variants.length;
  const infrastructure = [...states.values()].filter(state => state === 'inconclusive' || state === 'infrastructure-failure').length
    + unexpected.length;
  const falsePositive = scenarios.filter(row => get('healthy', row) === 'assertion-failure').length;
  const reasons = [...issues];
  if (!plan && !reasons.length) reasons.push('No validated plan.');
  if (falsePositive) reasons.push(`${falsePositive} healthy assertions failed.`);
  if (interrupted) reasons.push(`${interrupted} browser execution(s) ended with an infrastructure error.`);
  if (missingRuns) reasons.push(`${missingRuns} expected browser execution(s) are missing.`);
  if (duplicateRuns) reasons.push(`${duplicateRuns} duplicate browser execution record(s).`);
  if (malformed) reasons.push(`${malformed} browser execution(s) have incomplete or invalid trace evidence.`);
  for (const run of unexpected) reasons.push(`Unexpected browser execution for ${run.variant} / ${run.id}.`);
  if (missed.length) reasons.push(`${missed.length} seed(s) escaped this suite.`);
  if (inconclusive.length) reasons.push(`${inconclusive.length} seed(s) could not be evaluated.`);
  for (const risk of risks.filter(risk => !covered.includes(risk))) reasons.push(`${risk} has no passing behavioral proof.`);
  return {
    scenarios: new Set(scenarios.map(scenarioFingerprint)).size, steps: scenarios.reduce((sum, row) => sum + row.steps.length, 0),
    executions: runs.length, expectedRuns, falsePositive, healthyRuns: runs.filter(row => row.variant === 'healthy').length,
    infrastructure, interrupted, missingRuns, malformed, duplicateRuns, unexpectedRuns:unexpected.length,
    covered, riskWeight: covered.reduce((sum, risk) => sum + contract[risk].weight, 0),
    totalRisk: risks.reduce((sum, risk) => sum + contract[risk].weight, 0), inputIssues:issues.length,
    detected, missed, inconclusive, mutants, mutationDenominator: mutants.length,
    readiness: reasons.length ? 'BLOCKED' : 'READY FOR HUMAN REVIEW', reasons,
  };
}

export function compare(baseline: ReturnType<typeof assess>, candidate: ReturnType<typeof assess>, manual?: Plan, proposed?: Plan) {
  const scored = [baseline, candidate].every(suite => suite.scenarios > 0
    && suite.inputIssues === 0 && suite.infrastructure === 0 && suite.falsePositive === 0 && suite.inconclusive.length === 0);
  const manualActions = new Set(manual?.scenarios.map(controls));
  return {
    comparable: scored,
    baselineOnly: scored ? baseline.detected.filter(variant => !candidate.detected.includes(variant)) : null,
    candidateOnly: scored ? candidate.detected.filter(variant => !baseline.detected.includes(variant)) : null,
    deltaKills: scored ? candidate.detected.length - baseline.detected.length : null,
    candidatePathsAbsentFromBaseline: proposed ? proposed.scenarios.filter(row => !manualActions.has(controls(row))).length : null,
  };
}
