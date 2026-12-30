import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
type ArchivedReport = {
  rejectedPlan?: unknown;
  repairOf?: {sha256: string};
  candidate: {plan?: unknown; metrics: {executions: number; falsePositive: number; detected: string[]; missed: string[]}};
  comparison: {deltaKills: number};
};
import { validate } from '../src/validate.ts';

const snapshots = {
  'artifacts/history/initial-rejected.json': '837effdbc8fad764f152280bbe6a9e7bdb1a990a995611f982d4bbb4c32ab727',
  'artifacts/history/repair-rejected.json': 'ebeeda5c5199c43fdb291b4acacda347d42cd347336602187462aca2101584f0',
  'artifacts/history/followup-low-rejected.json': '7a42a30e04c2e6cfaa0d02b1788c46a4f9ef652005bcb71049504a21cd6c2cf1',
  'artifacts/live.json': 'ee8fa89f8b1c484a753930d0e86662259ccaa2b8b5e362b6266d0228c4412e50',
} as const;

test('published live evidence preserves the captured input and validated repair', async () => {
  const [initial, repair, followup, measured] = await Promise.all(
    Object.entries(snapshots).map(async ([file, expected]) => {
      const bytes = await readFile(file);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file);
      return JSON.parse(bytes.toString('utf8')) as ArchivedReport;
    }),
  );
  for (const rejected of [initial, repair, followup]) {
    assert.ok(validate(rejected.rejectedPlan).issues.length);
    assert.equal(rejected.candidate.metrics.executions, 0);
  }
  assert.equal(repair.repairOf?.sha256, snapshots['artifacts/history/initial-rejected.json']);
  assert.deepEqual(measured.repairOf, followup.repairOf);
  assert.equal(measured.repairOf?.sha256, snapshots['artifacts/history/repair-rejected.json']);
  assert.ok(validate(measured.candidate.plan).plan);
  assert.equal(measured.candidate.metrics.executions, 54);
  assert.equal(measured.candidate.metrics.falsePositive, 0);
  assert.equal(measured.candidate.metrics.detected.length, 7);
  assert.deepEqual(measured.candidate.metrics.missed, ['viewerPay']);
  assert.equal(measured.comparison.deltaKills, 3);
});
