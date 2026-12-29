import assert from 'node:assert/strict';
import test from 'node:test';
import { baseline, replay } from '../fixtures/replay.ts';
import { execute } from '../src/browser.ts';
import { assess, compare } from '../src/compare.ts';
import { plannerInput } from '../src/planner.ts';
import { validate } from '../src/validate.ts';

test('planner payload supplies capabilities and business rules, with benchmark data held out', () => {
  const input = plannerInput();
  assert.deepEqual(Object.keys(input).sort(), ['actions','budget','contract','observations','setup']);
  const serialized = JSON.stringify(input);
  for (const value of ['RETRY-ACK','RELOAD-RETRY','restartRetry','revokedPending','staleApproval','canonical','assessment']) {
    assert.ok(!serialized.includes(value));
  }
});

test('validator accepts newly composed valid paths and derives proof from observations', () => {
  const result = validate({scenarios:[
    {id:'FRESH-COMBO', steps:['offline','online','reload','raiseQuote','submit','charged:0','approve','charged:29']},
    {id:'LATE-ROLE', steps:['delay','submit','reload','viewer','settle','charged:0','payEnabled:no']},
    {id:'RELOAD-ONLY', steps:['reload','submit','payments:1']},
  ]});
  assert.ok(result.plan, result.issues.join('\n'));
  assert.deepEqual(result.claims, {'FRESH-COMBO':['RC2'], 'LATE-ROLE':['RC3'], 'RELOAD-ONLY':[]});
});

test('validator rejects vacuous checks, impossible steps, invented expectations and duplicate plans', () => {
  for (const steps of [
    ['reload','payments:0'], ['submit','status:paid'], ['settle','payments:0'], ['retry','payments:1'],
    ['submit','charged:34'], ['submit','sameReceipt'], ['offline','submit','payments:1'], ['shell','charged:0'],
  ]) {
    assert.equal(validate({scenarios:[{id:'INVALID', steps}]}).plan, undefined, steps.join(' / '));
  }
  const repeated = validate({scenarios:[
    {id:'FIRST', steps:['submit','payments:1']}, {id:'SECOND', steps:['submit','charged:24']},
  ]});
  assert.match(repeated.issues.join(), /duplicates another action sequence/);
});

test('missing browser evidence is inconclusive and a blocked plan cannot get a positive delta', () => {
  const checked = validate(replay);
  const missing = assess(checked.plan, checked.claims, []);
  const invalid = assess(undefined, {}, [], ['Rejected']);
  assert.equal(missing.readiness, 'BLOCKED');
  assert.equal(missing.missingRuns, 54);
  assert.equal(missing.inconclusive.length, 8);
  assert.equal(compare(missing, invalid).deltaKills, null);
});

test('both suites run on all nine variants and the replay distinguishes the four hidden interactions', async () => {
  const manual = validate(baseline);
  const authored = validate(replay);
  assert.ok(manual.plan, manual.issues.join('\n'));
  assert.ok(authored.plan, authored.issues.join('\n'));
  const {runs} = await execute([{name:'manual',scenarios:manual.plan.scenarios},{name:'replay',scenarios:authored.plan.scenarios}]);
  const base = assess(manual.plan, manual.claims, runs.manual);
  const candidate = assess(authored.plan, authored.claims, runs.replay);
  assert.equal(base.executions, 54);
  assert.equal(candidate.executions, 54);
  assert.equal(base.falsePositive + candidate.falsePositive + base.infrastructure + candidate.infrastructure, 0);
  assert.equal(base.readiness, 'BLOCKED');
  assert.equal(candidate.readiness, 'READY FOR HUMAN REVIEW');
  assert.equal(candidate.riskWeight, 13);
  const delta = compare(base, candidate, manual.plan, authored.plan);
  assert.deepEqual(delta.candidateOnly, ['concurrent','restartRetry','revokedPending','staleApproval']);
  assert.deepEqual(delta.baselineOnly, []);
  assert.equal(delta.deltaKills, 4);
  assert.equal(delta.candidatePathsAbsentFromBaseline, 5);
  const tampered = runs.manual.map((run, i) => i === 0 ? {...run, trace:run.trace.slice(0, -1)} : run);
  assert.equal(assess(manual.plan, manual.claims, tampered).infrastructure, 1);
});
