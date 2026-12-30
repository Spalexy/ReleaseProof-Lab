import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { baseline } from '../fixtures/replay.ts';
import { plannerInput, plannerPrompt, promptVersion } from './planner.ts';
import { budget } from './spec.ts';
import { schema } from './validate.ts';

export const reportVersion = 1;
export const benchmarkVersion = 'checkout-nine-variants/1';
export const policyVersion = 'human-review/1';
export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const hashJson = (value: unknown) => sha256(JSON.stringify(value));

export type RunMode = 'replay' | 'live' | 'repair' | 'repair-followup';
export type Provenance = {
  mode: RunMode;
  origin: 'authored' | 'model' | 'repair';
  requestedModel: string | null;
  requestedEffort: 'low' | 'medium' | null;
  usage: 'unknown' | 'not-applicable';
  budget: Record<keyof typeof budget, number>;
  prompt: {version: string; hash: string | null};
  specHash: string;
  planSchemaHash: string;
  benchmark: {version: string; hash: string};
  policy: string;
  candidatePlanHash: string | null;
};

export async function provenance(mode: 'replay' | 'live', request: {model: string; effort: 'low' | 'medium'} | null,
  candidatePlanHash: string | null): Promise<Provenance> {
  const sources = await Promise.all(['browser', 'checkout', 'compare', 'spec', 'validate'].map(async name =>
    sha256(await readFile(new URL(`./${name}.ts`, import.meta.url)))));
  return {
    mode, origin:mode === 'live' ? 'model' : 'authored',
    requestedModel:request?.model ?? null, requestedEffort:request?.effort ?? null, usage:request ? 'unknown' : 'not-applicable',
    budget, prompt:{version:promptVersion, hash:request ? sha256(plannerPrompt()) : null},
    specHash:hashJson(plannerInput()), planSchemaHash:hashJson(schema),
    benchmark:{version:benchmarkVersion, hash:hashJson({sources, baseline})},
    policy:policyVersion, candidatePlanHash,
  };
}
