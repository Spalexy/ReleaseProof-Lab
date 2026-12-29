import { createHash } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import { defaultModel, liveTriage, triagePromptVersion } from './live.ts';
import type { Report } from './report.ts';
import type { Hypothesis } from './triage.ts';

const source = 'artifacts/live-plan-rejected-triage.json';
const output = 'artifacts/local/live-triage-retry.json';
// Pin the exact captured synthetic browser run. This command accepts no file arguments.
const expectedDigest = '21494dfdcb5c89d0085b0b3058c7019e5c6f6418f2470692bfb7f84e6ac18c15';
if (process.argv.length !== 2) throw new Error('Usage: npm run triage:retry');
const record = await readFile(source);
const digest = createHash('sha256').update(record).digest('hex');
if (digest !== expectedDigest) throw new Error('The verified synthetic evidence file has changed.');
const run = JSON.parse(record.toString('utf8')) as Report;
await mkdir('artifacts/local', { recursive: true });
// An exclusive local receipt prevents two invocations from spending a request on the same capture.
const receipt = await open(output, 'wx');
const base = {
  generatedAt: new Date().toISOString(), sourceReport: source, sourceSha256: digest,
  sourceGeneratedAt: run.generatedAt, sourcePlanner: run.source,
  modelRequested: defaultModel, effort: 'low', promptVersion: triagePromptVersion,
};
let result: typeof base & { status: 'accepted' | 'rejected'; hypotheses: Hypothesis[]; error?: string };
try {
  const hypotheses = await liveTriage(run.assessment.findings, defaultModel);
  result = { ...base, status: 'accepted', hypotheses };
  console.log(`Accepted ${hypotheses.length} evidence-linked hypotheses.`);
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  result = { ...base, status: 'rejected', hypotheses: [], error: reason };
  console.error(reason);
  process.exitCode = 1;
}
try {
  await receipt.writeFile(JSON.stringify(result, null, 2) + '\n');
} finally {
  await receipt.close();
}
console.log(`Triage receipt: ${output}`);
