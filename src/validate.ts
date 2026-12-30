import { actionNames, budget, scenarioFingerprint, stepNames } from './spec.ts';
import type { Action, Plan, Risk, Scenario } from './spec.ts';

export const schema = {
  type: 'object', additionalProperties: false, required: ['scenarios'],
  properties: { scenarios: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['id', 'steps'],
    properties: { id: { type: 'string', description: 'Unique uppercase scenario identifier.' },
      steps: { type: 'array', description: 'Ordered atomic actions and current-state observations under the shared budget.',
        items: { type: 'string', enum: stepNames } } },
  } } },
};

// Abstract contract model. This code never reads the app, mutant catalog or browser results.
function validateScenario(scenario: Scenario) {
  let state = 'ready';
  let online = true;
  let viewer = false;
  let lost = false;
  let delayed = false;
  let held = false;
  let quote = 24;
  let shown = 24;
  let charge = 0;
  let capturedAt = -1;
  let activity = 0;
  let observed = false;
  let repeat = false;
  let staleConsent = false;
  let consentExercised = false;
  let denied = false;
  let offlineAttempt = false;
  let recovered = false;
  const covered = new Set<Risk>();
  const assertions = new Set<string>();
  let duplicate = false;
  const fail = (step: string, reason: string) => ({ covered, issue: `${scenario.id} · ${step} · ${reason}` });

  for (const step of scenario.steps) {
    if (actionNames.includes(step as Action)) {
      assertions.clear();
      activity++;
      switch (step as Action) {
        case 'offline': if (!online) return fail(step, 'already offline'); online = false; continue;
        case 'online': if (online) return fail(step, 'already online'); online = true; continue;
        case 'viewer': if (viewer) return fail(step, 'already a viewer'); viewer = true; state = 'viewer'; denied = true; continue;
        case 'raiseQuote': if (quote >= 34) return fail(step, 'quote limit reached'); quote += 5; continue;
        case 'loseAck': if (lost || charge || viewer) return fail(step, 'a new acknowledgement is required'); lost = true; continue;
        case 'delay': if (delayed || held || charge || viewer) return fail(step, 'a new payment is required'); delayed = true; continue;
        case 'reload': continue;
        case 'submit':
        case 'doubleSubmit':
          if (state !== 'ready') return fail(step, 'Pay is unavailable');
          if (step === 'doubleSubmit') repeat = true;
          break;
        case 'retry':
          if (state !== 'lost' && state !== 'offline') return fail(step, 'Retry is unavailable');
          if (charge) repeat = true;
          break;
        case 'approve':
          if (state !== 'quote') return fail(step, 'Approve is unavailable');
          staleConsent = shown !== quote;
          consentExercised = true;
          break;
        case 'settle':
          if (!held) return fail(step, 'no payment is held');
          held = false;
          if (viewer) { state = 'viewer'; denied = true; continue; }
          break;
      }
      if (!online) { state = 'offline'; offlineAttempt = true; continue; }
      if (charge) { state = 'paid'; continue; }
      if (shown !== quote) { shown = quote; state = 'quote'; consentExercised = true; continue; }
      if (delayed) { delayed = false; held = true; state = 'pending'; continue; }
      charge = shown;
      state = lost ? 'lost' : 'paid';
      lost = false;
      if (offlineAttempt) recovered = true;
    } else {
      if (assertions.has(step)) duplicate = true;
      assertions.add(step);
      const actual = {
        status: state, payments: charge ? '1' : '0', charged: String(charge),
        quote: String(shown), payEnabled: state === 'ready' ? 'yes' : 'no',
      };
      if (step === 'captureReceipt') {
        if (!charge || capturedAt === activity) return fail(step, 'requires a fresh recorded receipt');
        capturedAt = activity;
        continue;
      }
      if (step === 'sameReceipt') {
        if (capturedAt < 0 || capturedAt === activity || !repeat || state !== 'paid') {
          return fail(step, 'requires a captured receipt and a completed repeat payment action');
        }
      } else {
        const [field, expected] = step.split(':');
        if (actual[field as keyof typeof actual] !== expected) return fail(step, 'expected value contradicts the contract');
      }
      const ledger = step.startsWith('payments:') || step.startsWith('charged:');
      if (repeat && state === 'paid' && (ledger || step === 'sameReceipt')) covered.add('RC1');
      if (consentExercised && ((state === 'quote' && (ledger || step.startsWith('quote:')))
        || (state === 'paid' && !staleConsent && step.startsWith('charged:')))) covered.add('RC2');
      if (denied && (step === 'payEnabled:no' || step === 'payments:0' || step === 'charged:0')) covered.add('RC3');
      if (offlineAttempt && ((state === 'offline' && ledger) || (recovered && state === 'paid' && ledger))) covered.add('RC4');
      if (covered.size || (charge > 0 && ledger) || (held && step === 'status:pending')) observed = true;
    }
  }
  if (duplicate || !observed || actionNames.includes(scenario.steps.at(-1) as Action)
    || scenario.steps.at(-1) === 'captureReceipt') {
    return fail('scenario', 'requires a distinct behavioral observation after its actions');
  }
  return { covered, issue: '' };
}

export function validate(input: unknown, {localIds = false} = {}) {
  const issues: string[] = [];
  const claims: Record<string, Risk[]> = {};
  const ids = new Set<string>();
  const fingerprints = new Set<string>();
  const scenarios: Scenario[] = [];
  const candidate = input as Partial<Plan> | null;
  if (!candidate || typeof candidate !== 'object' || Object.keys(candidate).length !== 1
    || !Array.isArray(candidate.scenarios) || !candidate.scenarios.length || candidate.scenarios.length > budget.scenarios) {
    return { issues: ['Expected a bounded scenarios array and no extra fields.'], claims };
  }
  let steps = 0;
  for (const [index, scenario] of candidate.scenarios.entries()) {
    if (!scenario || typeof scenario !== 'object' || Object.keys(scenario).length !== 2
      || typeof scenario.id !== 'string' || !/^[A-Z][A-Z0-9-]{1,23}$/.test(scenario.id)
      || !Array.isArray(scenario.steps) || !scenario.steps.length || scenario.steps.length > budget.stepsPerScenario
      || !scenario.steps.every(step => typeof step === 'string' && stepNames.includes(step))) {
      issues.push('Invalid scenario ID, fields, step count or action outside the allowlist.');
      continue;
    }
    const local = {id:localIds ? `PLAN-${index + 1}` : scenario.id, steps:scenario.steps};
    if (ids.has(scenario.id)) issues.push(`Duplicate scenario ID ${local.id}.`);
    ids.add(scenario.id);
    steps += scenario.steps.length;
    const fingerprint = scenarioFingerprint(scenario);
    if (fingerprints.has(fingerprint)) issues.push(`${local.id} duplicates another scenario's action and assertion sequence.`);
    fingerprints.add(fingerprint);
    const { covered, issue } = validateScenario(local);
    if (issue) issues.push(issue);
    claims[local.id] = [...covered];
    scenarios.push(local);
  }
  if (steps > budget.totalSteps) issues.push('Plan exceeds the aggregate step budget.');
  return { issues, claims, plan: issues.length ? undefined : {scenarios} };
}
