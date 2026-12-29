import assert from 'node:assert/strict';
import test from 'node:test';
import { replay } from '../fixtures/replay.ts';
import { execute } from '../src/browser.ts';
import { evaluate } from '../src/gate.ts';

test('mobile browser matrix detects each seed on its intended criterion', async () => {
  const { results } = await execute(replay.scenarios);
  const run = evaluate(replay, results);
  assert.deepEqual(run.metrics, {
    riskVerified: 13, riskTotal: 13, mutantDetected: 4, mutantTotal: 4,
    falsePositive: 0, healthyRun: 4, browserScenarios: 20, interruptions: 0,
  });
  assert.equal(run.decisions[0].status, 'READY FOR HUMAN REVIEW');
  assert.ok(run.decisions.slice(1).every(d => d.status === 'BLOCKED'));
  for (const seed of run.benchmark) {
    const mismatches = run.findings.filter(row => row.variant === seed.variant);
    assert.ok(mismatches.length > 0);
    assert.ok(mismatches.every(row => row.criterion === seed.criterion));
  }
  assert.ok(run.findings.some(({ observation }) =>
    observation.step === 'receiptSame' && observation.expected === 'R-001' && observation.actual === 'R-002'));
  const incomplete = [...results];
  incomplete[0] = { ...incomplete[0], trace: incomplete[0].trace.slice(0, 2) };
  assert.ok(evaluate(replay, incomplete).decisions.every(d => d.status === 'BLOCKED'));
});
