import { contract, paths } from './contract.ts';
import type { Criterion, Plan, Step } from './contract.ts';

const criteria = Object.keys(contract.criteria) as Criterion[];
const steps = [...new Set(Object.values(paths).flat())];
const criterionSet = new Set<string>(criteria);

export const planSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['review', 'scenarios'],
  properties: {
    review: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['criterion', 'concern'],
      properties: { criterion: { type: 'string', enum: criteria }, concern: { type: 'string' } },
    } },
    scenarios: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['id', 'criterion', 'steps'],
      properties: {
        id: { type: 'string' }, criterion: { type: 'string', enum: criteria },
        steps: { type: 'array', items: { type: 'string', enum: steps } },
      },
    } },
  },
};

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validate(input: unknown): { plan?: Plan; issues: string[] } {
  if (!record(input, ['review', 'scenarios']) || !Array.isArray(input.review)
    || !Array.isArray(input.scenarios) || input.review.length > 8 || input.scenarios.length > 8) {
    return { issues: ['Expected bounded review and scenarios arrays with no extra fields.'] };
  }
  const issues: string[] = [];
  const reviews = new Set<string>();
  const ids = new Set<string>();
  const covered = new Set<string>();
  for (const row of input.review) {
    if (!record(row, ['criterion', 'concern']) || typeof row.criterion !== 'string'
      || !criterionSet.has(row.criterion) || reviews.has(row.criterion)
      || typeof row.concern !== 'string' || row.concern.trim().length < 12 || row.concern.length > 350) {
      issues.push('Invalid review entry or repeated criterion.');
      continue;
    }
    reviews.add(row.criterion);
  }
  for (const row of input.scenarios) {
    if (!record(row, ['id', 'criterion', 'steps']) || typeof row.id !== 'string'
      || !/^[A-Z][A-Z0-9-]{1,23}$/.test(row.id) || ids.has(row.id)
      || typeof row.criterion !== 'string' || !criterionSet.has(row.criterion)
      || !Array.isArray(row.steps) || row.steps.length > 16
      || !row.steps.every(step => typeof step === 'string' && steps.includes(step as Step))) {
      issues.push('Invalid scenario ID, criterion, fields or step outside the allowlist.');
      continue;
    }
    ids.add(row.id);
    const path = paths[row.criterion as Criterion];
    const proposed = row.steps;
    if (proposed.length !== path.length || !path.every((step, i) => proposed[i] === step)) {
      issues.push(`${row.id} does not exercise the required ${row.criterion} observations in order.`);
      continue;
    }
    covered.add(row.criterion);
  }
  for (const id of criteria) {
    if (!reviews.has(id)) issues.push(`Missing requirement review for ${id}.`);
    if (!covered.has(id)) issues.push(`Missing executable proof for ${id}.`);
  }
  return issues.length ? { issues } : { plan: input as unknown as Plan, issues };
}
