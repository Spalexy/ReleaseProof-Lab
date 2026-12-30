import { defaultModel, requestCodexPlan } from './live.ts';
import { actions, budget, contract, observations, setup } from './spec.ts';
import { schema } from './validate.ts';

export const model = defaultModel;
export const promptVersion = 'releaseproof-planner/2.1';

export function plannerInput() {
  return { contract, actions, observations, setup, budget };
}

export function plannerPrompt() {
  return 'Design your own small, diverse suite of executable mobile-web checkout tests. Use only the synthetic brief below. '
    + 'Do not browse, inspect files, use tools, or ask for more information. '
    + 'Allocate the budget across the business risks and interactions. Choose your own sequences. '
    + 'A step is an action name, a field:value observation (such as charged:24), captureReceipt, or sameReceipt. '
    + 'Assert behaviors after their triggers. Include actual count or amount where relevant. Each test ends with an observation. '
    + 'Use unique uppercase scenario IDs of 2–24 characters, letters/digits/hyphens, and distinct action sequences. '
    + 'Return only a JSON object containing scenarios with id and steps.\n' + JSON.stringify(plannerInput());
}

export function requestPlan(effort: 'low' | 'medium', progress: (message: string) => void) {
  return requestCodexPlan(plannerPrompt(), schema, model, progress, effort);
}
