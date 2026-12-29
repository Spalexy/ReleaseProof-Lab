import assert from 'node:assert/strict';
import test from 'node:test';
import type { Finding } from '../src/gate.ts';
import { triageSchema, validateTriage } from '../src/triage.ts';

const first: Finding = {
  key: 'duplicate/LOST-ACK/1', variant: 'duplicate', scenario: 'LOST-ACK', criterion: 'RC1',
  observation: { step: 'receiptSame', expected: 'R-001', actual: 'R-002', outcome: 'fail' },
};
const second: Finding = {
  ...first, key: 'duplicate/LOST-ACK/2',
  observation: { step: 'paymentCount:1', expected: '1', actual: '2', outcome: 'fail' },
};
const findings = [first, second];
const rows = [
  { evidence: first.key, explanation: 'The retry may use a different receipt.' },
  { evidence: second.key, explanation: 'The retry may create a second payment.' },
];

test('schema enumerates only the current evidence keys and the validator accepts complete triage', () => {
  const keys = triageSchema(findings).properties.hypotheses.items.properties.evidence.enum;
  assert.deepEqual(keys, [first.key, second.key]);
  assert.deepEqual(validateTriage({ hypotheses: rows }, findings), rows);
});

test('triage rejects missing, invented, duplicate, overly long and insubstantial hypotheses', () => {
  assert.throws(() => validateTriage({ hypotheses: rows.slice(0, 1) }, findings), /exactly 2/);
  assert.throws(() => validateTriage({ hypotheses: [rows[0], { ...rows[1], evidence: 'invented' }] }, findings), /unknown evidence key/);
  assert.throws(() => validateTriage({ hypotheses: [rows[0], { ...rows[1], evidence: first.key }] }, findings), /repeats an evidence key/);
  for (const explanation of ['retry retry retry retry', 'The retry may debit again.'.repeat(20), 'A retry\nmay create a debit.']) {
    assert.throws(() => validateTriage({ hypotheses: [rows[0], { ...rows[1], explanation }] }, findings), /readable explanation/);
  }
  assert.throws(() => validateTriage({ hypotheses: [{ ...rows[0], approved: true }, rows[1]] }, findings), /invalid object shape/);
});
