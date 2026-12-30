import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { baseline, replay } from '../fixtures/replay.ts';
import type { Run } from '../src/browser.ts';
import { variants } from '../src/checkout.ts';
import { compare, evaluateSuite } from '../src/compare.ts';
import { compareRuns } from '../src/history-comparison.ts';
import { listRuns, readRun, reserveRun, saveRun } from '../src/history.ts';
import { hashJson, provenance, reportVersion } from '../src/provenance.ts';
import { render } from '../src/report.ts';
import type { Report } from '../src/report.ts';
import { actionNames, receiptExpectation } from '../src/spec.ts';
import type { Action, Plan } from '../src/spec.ts';
import { validate } from '../src/validate.ts';

const epoch = new Date('2026-12-30T08:12:34.567Z');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function sampleTraces(plan: Plan): Run[] {
  return variants.flatMap(variant => plan.scenarios.map(({id, steps}, index) => {
    const trace: Run['trace'] = steps.map(step => {
      const expected = step === 'reload' ? 'page reloaded' : actionNames.includes(step as Action) ? 'control available'
        : step === 'captureReceipt' ? receiptExpectation : step === 'sameReceipt' ? 'R-1' : step.split(':')[1];
      return {step, expected, observed:step === 'captureReceipt' ? 'R-1' : expected, outcome:'pass'};
    });
    if (index === 0 && variant !== 'healthy') {
      Object.assign(trace.at(-1)!, {observed:'2', outcome:'fail'});
    }
    return {variant, id, trace};
  }));
}

async function sample(reservation: Awaited<ReturnType<typeof reserveRun>>, invalid = false): Promise<Report> {
  const {plan, claims} = validate(structuredClone(replay));
  assert.ok(plan);
  const manual = validate(baseline);
  assert.ok(manual.plan);
  const base = evaluateSuite('healthy', manual.plan, manual.claims, sampleTraces(manual.plan));
  const candidate = invalid ? evaluateSuite('healthy', undefined, {}, [], ['Rejected'], base.metrics)
    : evaluateSuite('healthy', plan, claims, sampleTraces(plan), [], base.metrics);
  return {
    runId:reservation.runId, generatedAt:reservation.generatedAt, schemaVersion:reportVersion,
    provenance:invalid ? await provenance('live', {model:'model-a', effort:'low'}, null)
      : await provenance('replay', null, hashJson(plan)),
    browser:'Chromium 123', platform:'linux/x64',
    baseline:{source:'Synthetic baseline', ...base}, candidate:{source:'Synthetic candidate', ...candidate},
    comparison:compare(base.metrics, candidate.metrics, base.plan, candidate.plan),
  };
}

test('history keeps colliding, partial, complete and invalid attempts distinct', async t => {
  const root = await mkdtemp(join(tmpdir(), 'releaseproof-history-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  assert.deepEqual(await listRuns(join(root, 'missing')), {records:[], skipped:[]});
  const partial = await reserveRun(root, epoch, () => uuid(1));
  await writeFile(join(partial.path, 'report.json'), '{"incomplete": true}');
  const attempts = [1, 2];
  const left = await reserveRun(root, epoch, () => uuid(attempts.shift()!));
  const report = await sample(left);
  await saveRun(left, report, render(report));
  await assert.rejects(saveRun(left, report, render(report)), {code:'EEXIST'});
  await assert.rejects(reserveRun(root, epoch, () => uuid(2)), /Unable to reserve a unique run ID/);
  const right = await reserveRun(root, epoch, () => uuid(3));
  const rejected = await sample(right, true);
  await saveRun(right, rejected, render(rejected));

  const {records, skipped} = await listRuns(root);
  assert.deepEqual(records.map(record => record.runId), [right.runId, left.runId]);
  assert.deepEqual(skipped, [partial.runId]);
  const [invalid, complete] = records;
  assert.equal(complete.candidate.detected.length, 8);
  assert.equal(complete.candidate.gate, 'READY FOR HUMAN REVIEW');
  assert.equal(invalid.candidate.evidence, 'invalid');
  assert.equal(invalid.candidate.gate, 'BLOCKED');
  const mismatched = compareRuns(complete, invalid);
  assert.equal(mismatched.comparable, false);
  assert.match(mismatched.reasons.join(), /candidate benchmark evidence is measured vs invalid/);
  assert.ok(mismatched.rows.every(row => row.delta === '—'));
  assert.equal(compareRuns(complete, complete).rows.find(row => row.metric === 'Seed detections')?.delta, '0');
  assert.match(await readFile(join(left.path, 'report.html'), 'utf8'), /Selected build behavior/);

  const live = { ...complete, provenance:{...complete.provenance, mode:'live', origin:'model',
    requestedModel:'model-a', requestedEffort:'low', usage:'unknown', prompt:{...complete.provenance.prompt, hash:'a'.repeat(64)}} } as const;
  const otherModel = {...live, provenance:{...live.provenance, requestedModel:'model-b'}};
  const modelComparison = compareRuns(live, otherModel);
  assert.equal(modelComparison.comparable, true);
  assert.match(modelComparison.notes.join(), /Requested models differ/);
  const changed = compareRuns(complete, {...live, provenance:{...live.provenance, specHash:'b'.repeat(64),
    budget:{...live.provenance.budget, scenarios:5}, benchmark:{version:'checkout/2', hash:'c'.repeat(64)}}});
  assert.equal(changed.comparable, false);
  for (const message of [/modes differ/, /budgets differ/, /specifications differ/, /Benchmark versions differ/]) {
    assert.match(changed.reasons.join(), message);
  }
});

test('history rejects unsafe IDs, symlinks, missing metrics and modified evidence', async t => {
  const root = await mkdtemp(join(tmpdir(), 'releaseproof-history-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const reserved = await reserveRun(root, epoch, () => uuid(4));
  const report = await sample(reserved);
  await saveRun(reserved, report, render(report));

  for (const id of ['../report', reserved.runId + '\n', reserved.runId + '/report.json']) {
    await assert.rejects(readRun(root, id), /Invalid run ID/);
  }
  const linked = reserved.runId.replace(uuid(4), uuid(5));
  await symlink(reserved.path, join(root, linked));
  await assert.rejects(readRun(root, linked), /real history directory/);
  const manifest = join(reserved.path, 'record.json');
  const saved = await readFile(manifest, 'utf8');
  const tampered = JSON.parse(saved);
  delete tampered.candidate.healthyMeasured;
  await writeFile(manifest, JSON.stringify(tampered));
  await assert.rejects(readRun(root, reserved.runId), /missing run metadata/);
  await writeFile(manifest, '{broken');
  await assert.rejects(readRun(root, reserved.runId), SyntaxError);
  tampered.candidate.healthyMeasured = report.candidate.metrics.healthyMeasured;
  tampered.candidate.steps++;
  await writeFile(manifest, JSON.stringify(tampered));
  await assert.rejects(readRun(root, reserved.runId), /contradicts its JSON report/);
  await writeFile(manifest, saved);
  await writeFile(join(reserved.path, 'report.html'), '<html>modified</html>');
  await assert.rejects(readRun(root, reserved.runId), /checksum mismatch/);
  assert.deepEqual((await listRuns(root)).skipped, [linked, reserved.runId]);
});

test('history rejects checksummed reports that contradict the benchmark or its traces', async t => {
  const root = await mkdtemp(join(tmpdir(), 'releaseproof-history-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const attacks: {name: string; edit: (report: Report) => void; error: RegExp}[] = [
    {name:'remove all candidate runs', edit: report => { report.candidate.runs.length = 0; },
      error:/contradict execution evidence/},
    {name:'corrupt a candidate trace', edit: report => { report.candidate.runs[0].trace[0].outcome = 'fail'; },
      error:/contradict execution evidence/},
    {name:'change the measured denominator to seven seeds', edit: report => {
      report.candidate.metrics.detected.pop();
      Object.assign(report.candidate.metrics, {mutationDenominator:7, executions:48, expectedRuns:48, uniqueExecutions:48});
    }, error:/contradict execution evidence/},
    {name:'invent a seed', edit: report => { (report.candidate.metrics.detected as string[])[0] = 'unrelatedSeed'; },
      error:/contradict execution evidence/},
    {name:'inflate planned steps', edit: report => { Object.assign(report.candidate.metrics, {steps:99}); },
      error:/contradict execution evidence/},
    {name:'change the saved plan beyond budget', edit: report => {
      const {plan} = report.candidate;
      assert.ok(plan);
      plan.scenarios[0].steps.push(...Array<string>(80).fill('reload'));
      report.provenance.candidatePlanHash = hashJson(plan);
    }, error:/inconsistent plan hash/},
    {name:'substitute a benchmark fingerprint', edit: report => {
      report.provenance.benchmark.hash = 'a'.repeat(64);
    }, error:/Unsupported benchmark provenance/},
    {name:'claim zero healthy measurements', edit: report => {
      Object.assign(report.candidate.metrics, {healthyMeasured:0});
    }, error:/contradict execution evidence/},
    {name:'claim inconclusive build with unchanged traces', edit: report => {
      Object.assign(report.candidate.build, {evidenceStatus:'inconclusive', status:'inconclusive', passed:0});
      Object.assign(report.candidate.gate, {status:'BLOCKED'});
    }, error:/contradict execution evidence/},
  ];
  for (const [index, attack] of attacks.entries()) {
    const reservation = await reserveRun(root, epoch, () => uuid(index + 10));
    const report = await sample(reservation);
    attack.edit(report);
    await saveRun(reservation, report, render(report));
    await assert.rejects(readRun(root, reservation.runId), attack.error, attack.name);
  }
  const {records, skipped} = await listRuns(root);
  assert.equal(records.length, 0);
  assert.equal(skipped.length, attacks.length);
});

test('history preserves correctly recorded partial attempts and suppresses inconclusive build deltas', async t => {
  const root = await mkdtemp(join(tmpdir(), 'releaseproof-history-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const complete = await reserveRun(root, epoch, () => uuid(30));
  const report = await sample(complete);
  await saveRun(complete, report, render(report));
  const saved = await readRun(root, complete.runId);
  const partial = await reserveRun(root, epoch, () => uuid(31));
  const attempt = await sample(partial);
  const {plan, claims} = validate(attempt.candidate.plan);
  const runs = attempt.candidate.runs.slice(1);
  Object.assign(attempt.candidate, evaluateSuite('healthy', plan, claims, runs, [], attempt.baseline.metrics));
  attempt.comparison = compare(attempt.baseline.metrics, attempt.candidate.metrics, attempt.baseline.plan, plan);
  await saveRun(partial, attempt, render(attempt));
  const recovered = await readRun(root, partial.runId);
  assert.equal(recovered.candidate.executions, 53);
  assert.equal(recovered.candidate.buildEvidence, 'inconclusive');
  assert.equal(recovered.candidate.gate, 'BLOCKED');

  const inconclusiveBuild = {...saved, candidate:{...saved.candidate, buildEvidence:'inconclusive',
    build:'inconclusive', buildPassed:0, gate:'BLOCKED'}} as const;
  const comparison = compareRuns(saved, inconclusiveBuild);
  assert.equal(comparison.comparable, false);
  assert.match(comparison.reasons.join(), /candidate build evidence is measured vs inconclusive/);
  assert.ok(comparison.rows.every(row => row.delta === '—'));
  assert.deepEqual(await readRun(root, complete.runId), saved);
});
