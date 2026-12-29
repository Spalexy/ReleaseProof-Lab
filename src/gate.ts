import { contract } from './contract.ts';
import type { Criterion, Plan } from './contract.ts';
import type { Observation, Result } from './browser.ts';
import { variants } from './checkout.ts';
import type { Variant } from './checkout.ts';

const criteria = Object.keys(contract.criteria) as Criterion[];
const seeds = (Object.keys(variants) as Variant[]).filter(id => id !== 'healthy');
const totalWeight = criteria.reduce((sum, id) => sum + contract.criteria[id].weight, 0);
const passing = (result: Result) => result.trace.length > 0 && result.trace.every(item => item.outcome === 'pass');
export type Finding = { key: string; variant: Variant; scenario: string; criterion: Criterion; observation: Observation };

export function evaluate(plan: Plan | undefined, results: Result[], initialIssues: string[] = []) {
  const runtimeIssues = [...initialIssues];
  if (!plan && runtimeIssues.length === 0) runtimeIssues.push('Missing validated plan.');
  if (plan) {
    for (const variant of Object.keys(variants) as Variant[]) {
      for (const scenario of plan.scenarios) {
        const runs = results.filter(run => run.variant === variant && run.id === scenario.id);
        const run = runs[0];
        if (runs.length !== 1 || !run.trace.length || run.criterion !== scenario.criterion
          || run.trace.some((item, i) => item.step !== scenario.steps[i] || item.outcome === 'error')
          || (passing(run) && run.trace.length !== scenario.steps.length)) {
          runtimeIssues.push(`Missing, incomplete or interrupted browser evidence for ${variant}/${scenario.id}.`);
        }
      }
    }
  }
  const healthy = results.filter(result => result.variant === 'healthy');
  const verified = criteria.filter(id => {
    const evidence = healthy.filter(run => run.criterion === id);
    const expected = plan?.scenarios.filter(scenario => scenario.criterion === id).length;
    return expected && evidence.length === expected && evidence.every(run => passing(run)
      && plan?.scenarios.some(scenario => scenario.id === run.id && scenario.steps.length === run.trace.length
        && scenario.steps.every((step, i) => run.trace[i].step === step)));
  });
  const benchmark = seeds.map(variant => {
    const criterion = variants[variant].target;
    const found = results.some(run => run.variant === variant && run.criterion === criterion
      && healthy.some(control => control.id === run.id && passing(control))
      && run.trace.some(item => item.outcome === 'fail') && !run.trace.some(item => item.outcome === 'error'));
    return { variant, criterion, detected: !runtimeIssues.length && found };
  });
  const findings: Finding[] = results.flatMap(run => run.trace
    .filter(observation => observation.outcome === 'fail')
    .map((observation, index) => ({
      key: `${run.variant}/${run.id}/${index + 1}`,
      variant: run.variant, scenario: run.id, criterion: run.criterion, observation,
    })));
  const decisions = (Object.keys(variants) as Variant[]).map(variant => {
    const reasons = [...runtimeIssues];
    for (const finding of findings.filter(item => item.variant === variant)) {
      const { step, expected, actual } = finding.observation;
      reasons.push(`${finding.criterion} · ${step} · expected ${expected}, observed ${actual}.`);
    }
    if (variant === 'healthy') {
      for (const id of criteria.filter(id => !verified.includes(id))) reasons.push(`${id} remains unverified.`);
      for (const seed of benchmark.filter(item => !item.detected)) reasons.push(`Benchmark did not verify ${seed.variant}.`);
    }
    return { variant, status: reasons.length ? 'BLOCKED' : 'READY FOR HUMAN REVIEW', reasons };
  });
  return { runtimeIssues, verified, benchmark, findings, decisions,
    metrics: {
      riskVerified: verified.reduce((sum, id) => sum + contract.criteria[id].weight, 0),
      riskTotal: totalWeight, mutantDetected: benchmark.filter(seed => seed.detected).length, mutantTotal: benchmark.length,
      falsePositive: healthy.filter(result => result.trace.some(item => item.outcome === 'fail')).length,
      healthyRun: healthy.length, browserScenarios: results.length,
      interruptions: results.filter(result => result.trace.some(item => item.outcome === 'error')).length,
    },
  };
}
