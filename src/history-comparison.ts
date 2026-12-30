import type { RunRecord } from './history.ts';

const signed = (n: number) => n > 0 ? `+${n}` : String(n);

export function compareRuns(left: RunRecord, right: RunRecord) {
  const a = left.provenance;
  const b = right.provenance;
  const conditions: [string, unknown, unknown][] = [
    ['Report schema versions differ.', left.schemaVersion, right.schemaVersion],
    ['Benchmark versions differ.', a.benchmark.version, b.benchmark.version],
    ['Benchmark implementations differ.', a.benchmark.hash, b.benchmark.hash],
    ['Business specifications differ.', a.specHash, b.specHash],
    ['Planner schema hashes differ.', a.planSchemaHash, b.planSchemaHash],
    ['Planner prompt versions differ.', a.prompt.version, b.prompt.version],
    ['Planner prompt hashes differ.', a.prompt.hash, b.prompt.hash],
    ['Review policies differ.', a.policy, b.policy],
    ['Scenario budgets differ.', a.budget.scenarios, b.budget.scenarios],
    ['Per-scenario step budgets differ.', a.budget.stepsPerScenario, b.budget.stepsPerScenario],
    ['Total step budgets differ.', a.budget.totalSteps, b.budget.totalSteps],
    ['Execution modes differ.', a.mode, b.mode],
    ['Plan origins differ.', a.origin, b.origin],
    ['Requested reasoning efforts differ.', a.requestedEffort, b.requestedEffort],
    ['Selected synthetic builds differ.', left.target, right.target],
    ['Browser versions differ.', left.browser, right.browser],
    ['Execution platforms differ.', left.platform, right.platform],
  ];
  const reasons = conditions.filter(([, x, y]) => x !== y).map(([reason]) => reason);
  const describe = (run: RunRecord) => `${run.provenance.mode} / ${run.provenance.origin}`
    + (run.provenance.requestedModel ? ` / requested ${run.provenance.requestedModel} (${run.provenance.requestedEffort})` : '')
    + ` / build ${run.target}`;
  const notes = [`Left: ${describe(left)}. Right: ${describe(right)}.`];
  if (a.requestedModel !== b.requestedModel) notes.push('Requested models differ. This is a comparison of recorded runs.');
  if (a.candidatePlanHash !== b.candidatePlanHash) notes.push('Candidate plan hashes differ.');
  const tables = (['baseline', 'candidate'] as const).map(suite => {
    const x = left[suite];
    const y = right[suite];
    if (x.evidence !== 'measured' || y.evidence !== 'measured') {
      reasons.push(`${suite} benchmark evidence is ${x.evidence} vs ${y.evidence}; both must be measured for run deltas.`);
    } else if (x.inconclusive.length || y.inconclusive.length) {
      reasons.push(`${suite} has inconclusive seed results.`);
    }
    if (x.buildEvidence !== 'measured' || y.buildEvidence !== 'measured') {
      reasons.push(`${suite} build evidence is ${x.buildEvidence} vs ${y.buildEvidence}; both must be measured for run deltas.`);
    }
    return {suite, x, y};
  });
  const comparable = reasons.length === 0;
  const display = (value: number, denominator?: number) => denominator === undefined ? String(value) : `${value}/${denominator}`;
  const rows = tables.flatMap(({suite, x, y}) => {
    const row = (metric: string, left: string, right: string, delta = '—') => ({suite, metric, left, right, delta});
    const numeric = (metric: string, x: number, y: number, denX?: number, denY?: number) =>
      row(metric, display(x, denX), display(y, denY),
        !comparable ? '—' : denX === denY ? signed(y - x) : 'different denominators');
    return [
      row('Benchmark evidence', x.evidence, y.evidence), row('Suite quality', x.status, y.status),
      row('Build behavior', x.build, y.build), row('Build evidence', x.buildEvidence, y.buildEvidence),
      row('Review gate', x.gate, y.gate),
      numeric('Build scenarios passed', x.buildPassed, y.buildPassed, x.buildExpected, y.buildExpected),
      numeric('Build assertion failures', x.buildFailures, y.buildFailures, x.buildExpected, y.buildExpected),
      numeric('Unique scenarios', x.scenarios, y.scenarios, a.budget.scenarios, b.budget.scenarios),
      numeric('Planned steps', x.steps, y.steps, a.budget.totalSteps, b.budget.totalSteps),
      numeric('Execution records', x.executions, y.executions, x.expectedRuns, y.expectedRuns),
      numeric('Unique expected execution IDs seen', x.uniqueExecutions, y.uniqueExecutions, x.expectedRuns, y.expectedRuns),
      numeric('Seed detections', x.detected.length, y.detected.length, x.mutationDenominator, y.mutationDenominator),
      numeric('Seeds missed', x.missed.length, y.missed.length, x.mutationDenominator, y.mutationDenominator),
      numeric('Seeds inconclusive', x.inconclusive.length, y.inconclusive.length, x.mutationDenominator, y.mutationDenominator),
      numeric('Weighted risk observed', x.riskWeight, y.riskWeight, x.totalRisk, y.totalRisk),
      numeric('Healthy false positives / measured', x.falsePositive, y.falsePositive, x.healthyMeasured, y.healthyMeasured),
      numeric('Healthy measured / expected', x.healthyMeasured, y.healthyMeasured, x.healthyExpected, y.healthyExpected),
      numeric('Infrastructure issues', x.infrastructure, y.infrastructure),
      numeric('Run-level issues', x.inputIssues, y.inputIssues),
    ];
  });
  const seedStates = ['detected', 'missed', 'inconclusive'] as const;
  const seedRows = tables.flatMap(({suite, x, y}) => {
    const names = new Set(seedStates.flatMap(state => [...x[state], ...y[state]]));
    return [...names].sort().map(seed => {
      const left = seedStates.find(state => x[state].includes(seed)) ?? 'absent';
      const right = seedStates.find(state => y[state].includes(seed)) ?? 'absent';
      const difference = !comparable || left === right ? '—'
        : left === 'detected' ? 'left only' : right === 'detected' ? 'right only' : '—';
      return {suite, seed, left, right, detection:difference};
    });
  });
  return {comparable, reasons, notes, rows, seedRows};
}
