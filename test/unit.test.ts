import assert from 'node:assert/strict';
import test from 'node:test';
import { adversarial, replay } from '../fixtures/replay.ts';
import { checkout } from '../src/checkout.ts';
import { evaluate } from '../src/gate.ts';
import { validateTriage } from '../src/triage.ts';
import { validate } from '../src/validate.ts';

test('the healthy ledger reuses the recorded payment after response loss', () => {
  const order = checkout('healthy');
  order.dispatch('loseAck');
  order.dispatch('pay');
  const first = order.snapshot();
  assert.equal(first.state, 'lost');
  assert.equal(first.paid, 1);
  order.dispatch('retry');
  assert.deepEqual(order.snapshot(), { ...first, state: 'paid' });
});

test('accepted replay is distinct from rejected output', () => {
  assert.deepEqual(validate(replay), { plan: replay, issues: [] });
  for (const [label, input] of Object.entries(adversarial)) {
    const validation = validate(input);
    assert.ok(validation.issues.length, label);
    assert.equal(validation.plan, undefined, label);
    assert.ok(evaluate(validation.plan, [], validation.issues).decisions.every(d => d.status === 'BLOCKED'), label);
  }
});

test('an accepted plan without browser evidence still blocks every candidate', () => {
  const run = evaluate(replay, []);
  assert.ok(run.runtimeIssues.length);
  assert.equal(run.metrics.riskVerified, 0);
  assert.ok(run.decisions.every(d => d.status === 'BLOCKED'));
});

test('advisory triage cannot cite invented evidence', () => {
  assert.throws(() => validateTriage({ hypotheses: [{ evidence: 'invented', explanation: 'A plausible but unsupported hypothesis.' }] }, []));
});
