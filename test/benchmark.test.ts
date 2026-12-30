import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { baseline, replay } from '../fixtures/replay.ts';
import { execute, type Run } from '../src/browser.ts';
import { assess, assessBuild, classify, compare, evaluateSuite, reviewGate } from '../src/compare.ts';
import { plannerInput } from '../src/planner.ts';
import { provenance, reportVersion } from '../src/provenance.ts';
import { render } from '../src/report.ts';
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
  const sameId = validate({scenarios:[
    {id:'SAME-ID', steps:['submit','status:paid','payments:1']},
    {id:'SAME-ID', steps:['raiseQuote','submit','status:quote','quote:29','payments:0','approve','charged:29']},
  ]});
  assert.match(sameId.issues.join(), /Duplicate scenario ID SAME-ID/);
  const local = validate({scenarios:[
    {id:'PRIVATE-TEXT', steps:['submit','status:paid','payments:1']},
    {id:'PRIVATE-TEXT', steps:['submit','charged:24']},
  ]}, {localIds:true});
  assert.match(local.issues.join(), /Duplicate scenario ID PLAN-2/);
  assert.doesNotMatch(JSON.stringify(local), /PRIVATE-TEXT/);
});

test('missing browser evidence is inconclusive and a blocked plan cannot get a positive delta', () => {
  const checked = validate(replay);
  const missing = assess(checked.plan, checked.claims, []);
  const invalid = assess(undefined, {}, [], ['Rejected']);
  assert.equal(missing.status, 'unknown');
  assert.equal(assessBuild('healthy', checked.plan, []).status, 'inconclusive');
  const rejected = evaluateSuite('healthy', undefined, {}, [], ['Rejected']);
  assert.equal(rejected.build.status, 'invalid');
  assert.equal(rejected.metrics.evidenceStatus, 'invalid');
  assert.equal(rejected.gate.status, 'BLOCKED');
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
  const baselineResult = evaluateSuite('healthy', manual.plan, manual.claims, runs.manual);
  const replayResult = evaluateSuite('healthy', authored.plan, authored.claims, runs.replay, [], base);
  assert.equal(baselineResult.build.status, 'required-assertions-passed');
  assert.equal(base.status, 'inadequate');
  assert.equal(baselineResult.gate.status, 'BLOCKED');
  assert.equal(replayResult.build.status, 'required-assertions-passed');
  assert.equal(candidate.status, 'adequate');
  assert.equal(replayResult.gate.status, 'READY FOR HUMAN REVIEW');

  const defective = evaluateSuite('duplicate', authored.plan, authored.claims, runs.replay, [], base);
  assert.equal(defective.build.status, 'functional-defect');
  assert.ok(defective.build.failedScenarios.length);
  assert.equal(defective.metrics.status, 'adequate');
  assert.equal(defective.gate.status, 'BLOCKED');
  assert.equal(candidate.riskWeight, 13);
  const delta = compare(base, candidate, manual.plan, authored.plan);
  assert.deepEqual(delta.candidateOnly, ['concurrent','restartRetry','revokedPending','staleApproval']);
  assert.deepEqual(delta.baselineOnly, []);
  assert.equal(delta.deltaKills, 4);
  assert.equal(delta.candidatePathsAbsentFromBaseline, 5);
  const tampered = runs.manual.map((run, i) => i === 0 ? {...run, trace:run.trace.slice(0, -1)} : run);
  assert.equal(assess(manual.plan, manual.claims, tampered).infrastructure, 1);
  const other = runs.replay.find(run => run.variant === 'duplicate' && run.id === 'REQUOTE-TWICE')!;
  for (const [evidence, issue] of [
    [runs.replay.map(run => run === other ? {...run, trace:run.trace.slice(0, -1)} : run), 'incomplete or invalid trace'],
    [[...runs.replay, other], 'duplicate executions'],
    [runs.replay.map(run => run === other ? {...run, id:'EXTRA'} : run), 'missing execution'],
    [[...runs.replay, {...other, id:'EXTRA'}], 'Unexpected browser execution'],
  ] satisfies [Run[], string][]) {
    const impaired = evaluateSuite('healthy', authored.plan, authored.claims, evidence, [], base);
    const {metrics} = impaired;
    assert.equal(impaired.build.status, 'required-assertions-passed');
    assert.equal(metrics.status, 'unknown');
    assert.equal(impaired.gate.status, 'BLOCKED');
    assert.equal(metrics.riskWeight, 13);
    assert.equal(metrics.healthyMeasured, 6);
    assert.deepEqual(metrics.detected, candidate.detected);
    assert.equal(compare(base, metrics).comparable, false);
    const html = render({schemaVersion:reportVersion, runId:'test', browser:'Chromium', generatedAt:'', platform:'',
      provenance:await provenance('replay', null, null),
      baseline:{source:'Baseline', ...baselineResult},
      candidate:{source:'Replay', ...impaired}, comparison:compare(base, metrics)});
    assert.ok(html.includes(issue), issue);
  }
  const contradiction = structuredClone(runs.manual);
  const assertion = contradiction.find(run => run.variant === 'concurrent' && run.id === 'RETRY-ACK')!.trace.at(-1)!;
  assert.equal(assertion.expected, assertion.observed);
  assertion.outcome = 'fail';
  const corrupt = assess(manual.plan, manual.claims, contradiction);
  assert.deepEqual(corrupt.detected, base.detected);
  assert.equal(corrupt.malformed, 1);
  const impossibleReceipt = runs.replay.map(run => run.variant === 'healthy' && run.id === 'RELOAD-RETRY'
    ? {...run, trace:run.trace.map(item => item.step === 'captureReceipt' || item.step === 'sameReceipt'
      ? {...item, expected:'', observed:''} : item)} : run);
  const impossible = assess(authored.plan, authored.claims, impossibleReceipt);
  assert.equal(impossible.status, 'unknown');
  const impossibleBuild = assessBuild('healthy', authored.plan, impossibleReceipt);
  assert.equal(impossibleBuild.status, 'inconclusive');
  assert.equal(reviewGate(impossibleBuild, impossible).status, 'BLOCKED');
  assert.equal(impossible.malformed, 1);
  const receiptRun = runs.manual.find(run => run.variant === 'concurrent' && run.id === 'RETRY-ACK')!;
  const captureIndex = receiptRun.trace.findIndex(item => item.step === 'captureReceipt');
  const impossibleCapture: Run = {...receiptRun, trace:[
    ...receiptRun.trace.slice(0, captureIndex),
    {step:'captureReceipt', expected:'recorded receipt', observed:'R-1', outcome:'fail'},
  ]};
  const falseKill = assess(manual.plan, manual.claims, runs.manual.map(run =>
    run === receiptRun ? impossibleCapture : run));
  assert.deepEqual(falseKill.detected, base.detected);
  assert.equal(falseKill.malformed, 1);
});

test('receipt evidence checks format at capture and uses the captured value on retry', () => {
  const scenario = {id:'RECEIPT', steps:['captureReceipt', 'sameReceipt']};
  const capture = {step:'captureReceipt', expected:'recorded receipt', observed:'R-1', outcome:'pass'} as const;
  const match = {step:'sameReceipt', expected:'R-1', observed:'R-1', outcome:'pass'} as const;
  const score = (...trace: Run['trace']) => classify({id:scenario.id, variant:'healthy', trace}, scenario);
  assert.equal(score(capture, match), 'pass');
  for (const observed of ['', 'recorded receipt', 'invalid']) {
    assert.equal(score({...capture, observed, outcome:'fail'}), 'assertion-failure');
    assert.equal(score({...capture, observed}), 'inconclusive');
  }
  for (const observed of ['R-2', '', 'invalid']) {
    assert.equal(score(capture, {...match, observed, outcome:'fail'}), 'assertion-failure');
  }
  assert.equal(score(capture, {...match, expected:'R-2', observed:'R-2'}), 'inconclusive');
});

test('context creation and cleanup failures preserve independent browser results', async t => {
  const launch = chromium.launch.bind(chromium);
  t.mock.method(chromium, 'launch', async (...args: Parameters<typeof launch>) => {
    const browser = await launch(...args);
    const newContext = browser.newContext.bind(browser);
    let attempt = 0;
    t.mock.method(browser, 'newContext', async (...options: Parameters<typeof newContext>) => {
      if (++attempt === 2) throw new Error('Injected newContext failure');
      const context = await newContext(...options);
      if (attempt === 3) {
        const close = context.close.bind(context);
        t.mock.method(context, 'close', async () => {
          await close();
          throw new Error('Injected close failure');
        });
      }
      return context;
    });
    return browser;
  });
  const [scenario] = baseline.scenarios;
  const {runs} = await execute([{name:'manual', scenarios:[scenario]}]);
  const [healthy, initialize, cleanup, later] = runs.manual;
  assert.equal(runs.manual.length, 9);
  assert.equal(classify(healthy, scenario), 'pass');
  assert.equal(classify(initialize, scenario), 'infrastructure-failure');
  assert.match(initialize.trace[0].observed, /Injected newContext failure/);
  assert.equal(classify(cleanup, scenario), 'infrastructure-failure');
  assert.equal(cleanup.trace.at(0)?.outcome, 'pass');
  assert.match(cleanup.trace.at(-1)!.observed, /Injected close failure/);
  assert.equal(classify(later, scenario), 'pass');
});

test('infrastructure errors do not count as kills and preserve other valid evidence', () => {
  const manual = validate(baseline);
  assert.ok(manual.plan);
  const healthyScenario = manual.plan.scenarios[0];
  const healthyTrace = healthyScenario.steps.map(step => {
    if (step === 'captureReceipt') return {step, outcome:'pass' as const, expected:'recorded receipt', observed:'R-1'};
    if (step === 'sameReceipt') return {step, outcome:'pass' as const, expected:'R-1', observed:'R-1'};
    const value = step.split(':')[1] ?? (step === 'reload' ? 'page reloaded' : 'control available');
    return {step, outcome:'pass' as const, expected:value, observed:value};
  });
  const runs = [
    {variant:'healthy' as const, id:healthyScenario.id, trace:healthyTrace},
    {variant:'duplicate' as const, id:healthyScenario.id, trace:[
      ...healthyTrace.slice(0, -1), {step:healthyScenario.steps.at(-1)!, outcome:'fail' as const, expected:'1', observed:'2'},
    ]},
    {variant:'premature' as const, id:healthyScenario.id, trace:[
      ...healthyTrace.slice(0, 2), {step:healthyScenario.steps[2], outcome:'error' as const, expected:'status:quote', observed:'TimeoutError: page.waitForFunction exceeded 2500ms'},
    ]},
  ];
  const score = assess(manual.plan, manual.claims, runs);
  assert.equal(score.detected.includes('duplicate'), true);
  assert.equal(score.detected.includes('premature'), false);
  assert.equal(score.infrastructure, 52);
  assert.equal(score.interrupted, 1);
  assert.equal(score.falsePositive, 0);
  assert.equal(reviewGate(assessBuild('healthy', manual.plan, runs), score).status, 'BLOCKED');
  assert.equal(score.executions, 3);
  // The valid healthy witness still counts even though another execution was interrupted.
  assert.equal(score.riskWeight, 5);
  assert.ok(score.covered.includes('RC1'));
  assert.equal(classify(runs[2], healthyScenario), 'infrastructure-failure');
  assert.equal(classify({...runs[1], trace:[
    {step:healthyScenario.steps[0], outcome:'fail', expected:'control available', observed:'control unavailable'},
  ]}, healthyScenario), 'inconclusive');
  const wrongExpectation = structuredClone(runs[1]);
  wrongExpectation.trace.at(-1)!.expected = '0';
  assert.equal(classify(wrongExpectation, healthyScenario), 'inconclusive');
});

test('duplicate fingerprints ignore IDs while preserving order and distinct assertion values', () => {
  const sameDifferentIds = validate({scenarios:[
    {id:'FIRST',steps:['submit','status:paid','charged:24','payments:1']},
    {id:'SECOND',steps:['submit','status:paid','charged:24','payments:1']},
  ]});
  assert.ok(sameDifferentIds.issues.some(issue => issue.includes('Duplicate scenario ID') === false
    && issue.includes('duplicates another scenario')));

  const distinct = validate({scenarios:[
    {id:'ORDER-ONE',steps:['loseAck','submit','status:lost','payments:1','captureReceipt','retry','sameReceipt','payments:1']},
    {id:'ORDER-TWO',steps:['loseAck','submit','status:lost','payments:1','captureReceipt','retry','payments:1','sameReceipt']},
    {id:'PRICE-24',steps:['submit','status:paid','charged:24','payments:1']},
    {id:'PRICE-29',steps:['raiseQuote','submit','status:quote','quote:29','payments:0','approve','status:paid','charged:29']},
  ]});
  assert.ok(distinct.plan, distinct.issues.join('\n'));
  assert.equal(assess(distinct.plan, distinct.claims, []).scenarios, 4);
});
