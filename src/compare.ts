import { variants } from './checkout.ts';
import type { Variant } from './checkout.ts';
import type { Run } from './browser.ts';
import { actionNames, contract } from './spec.ts';
import type { Action, Plan, Risk, Scenario } from './spec.ts';

type State = 'pass' | 'fail' | 'inconclusive';
const controls = (scenario: Scenario) => scenario.steps.filter(step => actionNames.includes(step as Action)).join('/');
export const risks = Object.keys(contract) as Risk[];

function classify(run: Run | undefined, scenario: Scenario): State {
  if (!run || !run.trace.length || run.trace.some((step, i) => step.step !== scenario.steps[i] || step.outcome === 'error')) return 'inconclusive';
  const last = run.trace.at(-1);
  if (last?.outcome === 'fail' && run.trace.slice(0, -1).every(step => step.outcome === 'pass')) return 'fail';
  return run.trace.length === scenario.steps.length && run.trace.every(step => step.outcome === 'pass') ? 'pass' : 'inconclusive';
}

export function assess(plan: Plan | undefined, claims: Record<string, Risk[]>, runs: Run[], issues: string[] = []) {
  const scenarios = plan?.scenarios ?? [];
  function get(variant: Variant, scenario: Scenario) {
    const found = runs.filter(run => run.variant === variant && run.id === scenario.id);
    return classify(found.length === 1 ? found[0] : undefined, scenario);
  }
  const covered = risks.filter(risk => scenarios.some(row => get('healthy', row) === 'pass' && claims[row.id]?.includes(risk)));
  const mutants = variants.filter(variant => variant !== 'healthy').map(variant => {
    const paired = scenarios.filter(row => get('healthy', row) === 'pass');
    const killedBy = paired.filter(row => get(variant, row) === 'fail').map(row => row.id);
    const complete = paired.length > 0 && paired.length === scenarios.length && paired.every(row => get(variant, row) !== 'inconclusive');
    return {variant, killedBy, result: killedBy.length ? 'detected' : complete ? 'missed' : 'inconclusive'};
  });
  const detected = mutants.filter(row => row.result === 'detected').map(row => row.variant);
  const missed = mutants.filter(row => row.result === 'missed').map(row => row.variant);
  const inconclusive = mutants.filter(row => row.result === 'inconclusive').map(row => row.variant);
  const expectedRuns = scenarios.length * variants.length;
  const infrastructure = variants.reduce((count, variant) =>
    count + scenarios.filter(row => get(variant, row) === 'inconclusive').length, 0);
  const interrupted = runs.filter(run => run.trace.some(row => row.outcome === 'error')).length;
  const missingRuns = Math.max(0, expectedRuns - runs.length);
  const falsePositive = scenarios.filter(row => get('healthy', row) === 'fail').length;
  const reasons = [...issues];
  if (!plan && !reasons.length) reasons.push('No validated plan.');
  if (falsePositive) reasons.push(`${falsePositive} healthy assertions failed.`);
  if (infrastructure) reasons.push(`${infrastructure} executions are interrupted, missing or incomplete.`);
  if (missed.length) reasons.push(`${missed.length} seed(s) escaped this suite.`);
  if (inconclusive.length) reasons.push(`${inconclusive.length} seed(s) could not be evaluated.`);
  for (const risk of risks.filter(risk => !covered.includes(risk))) reasons.push(`${risk} has no passing behavioral proof.`);
  return {
    scenarios: new Set(scenarios.map(controls)).size, steps: scenarios.reduce((sum, row) => sum + row.steps.length, 0),
    executions: runs.length, expectedRuns, falsePositive, healthyRuns: runs.filter(row => row.variant === 'healthy').length,
    infrastructure, interrupted, missingRuns, covered, riskWeight: covered.reduce((sum, risk) => sum + contract[risk].weight, 0),
    totalRisk: risks.reduce((sum, risk) => sum + contract[risk].weight, 0),
    detected, missed, inconclusive, mutants, mutationDenominator: mutants.length,
    readiness: reasons.length ? 'BLOCKED' : 'READY FOR HUMAN REVIEW', reasons,
  };
}

export function compare(baseline: ReturnType<typeof assess>, candidate: ReturnType<typeof assess>, manual?: Plan, proposed?: Plan) {
  const scored = [baseline, candidate].every(suite => suite.scenarios > 0
    && suite.infrastructure === 0 && suite.falsePositive === 0 && suite.inconclusive.length === 0);
  const manualActions = new Set(manual?.scenarios.map(controls));
  return {
    comparable: scored,
    baselineOnly: scored ? baseline.detected.filter(variant => !candidate.detected.includes(variant)) : null,
    candidateOnly: scored ? candidate.detected.filter(variant => !baseline.detected.includes(variant)) : null,
    deltaKills: scored ? candidate.detected.length - baseline.detected.length : null,
    candidatePathsAbsentFromBaseline: proposed ? proposed.scenarios.filter(row => !manualActions.has(controls(row))).length : null,
  };
}
