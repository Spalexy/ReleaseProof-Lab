import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { baseline, replay } from '../fixtures/replay.ts';
import { variants } from './checkout.ts';
import { compare, evaluateSuite } from './compare.ts';
import { hashJson, provenance, reportVersion, sha256 } from './provenance.ts';
import type { Provenance } from './provenance.ts';
import type { Report } from './report.ts';
import { validate } from './validate.ts';

export const historyRoot = 'artifacts/local/history';
const idPattern = /^[0-9]{8}T[0-9]{9}Z-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const stamp = (iso: string) => iso.replace(/[-:.]/g, '');
const hashPattern = /^[0-9a-f]{64}$/;
const limit = 2 * 1024 * 1024;

export function validRunId(id: string) {
  return idPattern.test(id) && id.length === 56;
}

type Suite = Report['candidate'];
const countKeys = [
  'scenarios', 'steps', 'executions', 'uniqueExecutions', 'expectedRuns', 'mutationDenominator', 'riskWeight', 'totalRisk',
  'falsePositive', 'healthyMeasured', 'healthyExpected', 'infrastructure', 'interrupted', 'missingRuns', 'duplicateRuns',
  'malformed', 'unexpectedRuns', 'inputIssues',
] as const;
const seedKeys = ['detected', 'missed', 'inconclusive'] as const;
type Counts = Record<typeof countKeys[number], number>;
type SeedSets = Record<typeof seedKeys[number], string[]>;

function counts(metrics: Suite['metrics']): Counts {
  return Object.fromEntries(countKeys.map(key => [key, metrics[key]])) as Counts;
}

function summarize({build, gate, metrics}: Suite) {
  return {
    ...counts(metrics),
    detected:metrics.detected, missed:metrics.missed, inconclusive:metrics.inconclusive,
    status:metrics.status, evidence:metrics.evidenceStatus, suiteReasons:metrics.reasons,
    build:build.status, buildEvidence:build.evidenceStatus, buildPassed:build.passed,
    buildExpected:build.expectedRuns, buildFailures:build.failures, buildReasons:build.reasons,
    gate:gate.status, gateReasons:gate.reasons,
  };
}

export type RunRecord = {
  schemaVersion: number;
  runId: string;
  generatedAt: string;
  provenance: Provenance;
  browser: string;
  platform: string;
  target: Suite['build']['target'];
  baseline: ReturnType<typeof summarize>;
  candidate: ReturnType<typeof summarize>;
  files: {json: string; html: string};
};

function runRecord(report: Report, files: RunRecord['files']): RunRecord {
  const {schemaVersion, runId, generatedAt, provenance, browser, platform} = report;
  return {
    schemaVersion, runId, generatedAt, provenance, browser, platform, target:report.candidate.build.target,
    baseline:summarize(report.baseline), candidate:summarize(report.candidate), files,
  };
}

async function ensureDirectory(path: string) {
  if (!(await lstat(path)).isDirectory()) throw new Error('Expected a real history directory.');
}

export async function reserveRun(root = historyRoot, now = new Date(), uuid: () => string = randomUUID) {
  const generatedAt = now.toISOString();
  await mkdir(root, {recursive:true, mode:0o700});
  await ensureDirectory(root);
  for (let attempt = 0; attempt < 5; attempt++) {
    const runId = `${stamp(generatedAt)}-${uuid()}`;
    if (!validRunId(runId)) throw new Error('Invalid generated run ID.');
    const path = join(root, runId);
    try {
      await mkdir(path, {mode:0o700});
      return {runId, generatedAt, path};
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Unable to reserve a unique run ID.');
}

export async function saveRun(reservation: Awaited<ReturnType<typeof reserveRun>>, report: Report, html: string) {
  const {path, runId, generatedAt} = reservation;
  if (runId !== report.runId || generatedAt !== report.generatedAt) throw new Error('Run metadata does not match its reservation.');
  const json = JSON.stringify(report, null, 2) + '\n';
  const record = runRecord(report, {json:sha256(json), html:sha256(html)});
  const options = {flag:'wx', mode:0o600} as const;
  await writeFile(join(path, 'report.json'), json, options);
  await writeFile(join(path, 'report.html'), html, options);
  await writeFile(join(path, 'record.pending'), JSON.stringify(record, null, 2) + '\n', options);
  await rename(join(path, 'record.pending'), join(path, 'record.json'));
  return {json, html};
}

async function readRegular(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid or oversized history file.');
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size) throw new Error('History file changed while reading.');
    return bytes.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const oneOf = (value: unknown, options: readonly string[]) => typeof value === 'string' && options.includes(value);
const label = (value: unknown) => typeof value === 'string' && /^[\w ./+-]{1,100}$/.test(value);
const syntheticName = (name: unknown) => typeof name === 'string' && /^[a-z][a-zA-Z0-9-]{0,63}$/.test(name);
const hash = (value: unknown) => typeof value === 'string' && hashPattern.test(value);
const reasons = (value: unknown) => Array.isArray(value) && value.every(reason =>
  typeof reason === 'string' && reason.length <= 500 && !/[\x00-\x1f\x7f-\x9f]/.test(reason));
const statuses = ['invalid', 'inconclusive', 'measured'] as const;

function validProvenance(p: unknown) {
  if (!object(p) || !oneOf(p.mode, ['replay', 'live', 'repair', 'repair-followup'])) return false;
  const budget = p.budget;
  if (!object(budget) || ![budget.scenarios, budget.stepsPerScenario, budget.totalSteps].every(n => count(n) && n > 0)
    || !object(p.prompt) || !label(p.prompt.version)
    || !hash(p.specHash) || !hash(p.planSchemaHash) || !object(p.benchmark)
    || !label(p.benchmark.version) || !hash(p.benchmark.hash) || !label(p.policy)
    || !(p.candidatePlanHash === null || hash(p.candidatePlanHash))) return false;
  if (p.mode === 'replay') return p.origin === 'authored' && p.requestedModel === null && p.requestedEffort === null
    && p.prompt.hash === null && p.usage === 'not-applicable';
  return p.origin === (p.mode === 'live' ? 'model' : 'repair')
    && label(p.requestedModel) && oneOf(p.requestedEffort, ['low', 'medium'])
    && hash(p.prompt.hash) && p.usage === 'unknown';
}

function validSummary(value: unknown) {
  if (!object(value) || !countKeys.every(key => count(value[key]))
    || !seedKeys.every(key => {
      const names = value[key];
      return Array.isArray(names) && names.every(syntheticName);
    })
    || !oneOf(value.evidence, statuses) || !oneOf(value.buildEvidence, statuses)
    || !oneOf(value.status, ['adequate', 'inadequate', 'unknown'])
    || !oneOf(value.build, ['functional-defect', 'required-assertions-passed', 'invalid', 'inconclusive'])
    || !oneOf(value.gate, ['READY FOR HUMAN REVIEW', 'BLOCKED'])
    || ![value.buildPassed, value.buildExpected, value.buildFailures].every(count)
    || ![value.suiteReasons, value.buildReasons, value.gateReasons].every(reasons)) return false;

  const m = value as Counts & SeedSets & {buildPassed: number; buildExpected: number; buildFailures: number};
  const names = [...m.detected, ...m.missed, ...m.inconclusive];
  const evidence = m.scenarios === 0 ? 'invalid' : m.infrastructure || m.inputIssues ? 'inconclusive' : 'measured';
  const quality = evidence !== 'measured' ? 'unknown'
    : m.falsePositive || m.detected.length !== m.mutationDenominator || m.riskWeight !== m.totalRisk ? 'inadequate' : 'adequate';
  const build = m.buildFailures ? 'functional-defect'
    : value.buildEvidence === 'measured' ? 'required-assertions-passed' : value.buildEvidence;
  return names.length === m.mutationDenominator && m.mutationDenominator > 0
    && new Set(names).size === names.length && m.riskWeight <= m.totalRisk
    && m.executions === m.uniqueExecutions + m.duplicateRuns + m.unexpectedRuns
    && m.uniqueExecutions + m.missingRuns === m.expectedRuns
    && m.infrastructure === m.missingRuns + m.duplicateRuns + m.unexpectedRuns + m.interrupted + m.malformed
    && m.expectedRuns === m.healthyExpected * (m.mutationDenominator + 1)
    && m.healthyExpected === m.scenarios && m.buildExpected === m.scenarios
    && m.falsePositive <= m.healthyMeasured && m.healthyMeasured <= m.healthyExpected
    && m.buildPassed + m.buildFailures <= m.buildExpected
    && (value.buildEvidence !== 'measured' || (m.buildPassed + m.buildFailures === m.buildExpected && m.buildExpected > 0))
    && value.evidence === evidence && value.status === quality && value.build === build
    && (value.gate === 'BLOCKED' || (quality === 'adequate' && build === 'required-assertions-passed'));
}

function validRuns(value: unknown) {
  return Array.isArray(value) && value.every(run => object(run) && typeof run.variant === 'string'
    && typeof run.id === 'string' && Array.isArray(run.trace)
    && run.trace.every(step => object(step) && typeof step.step === 'string'
      && typeof step.expected === 'string' && typeof step.observed === 'string'
      && oneOf(step.outcome, ['pass', 'fail', 'error'])));
}

const browserIssues = [
  'Chromium cleanup failed.',
  'Synthetic server cleanup failed.',
  'Chromium benchmark stopped before cleanup.',
  'The synthetic benchmark could not start.',
];

async function verifyEvidence(report: Report, record: RunRecord) {
  const {mode, requestedModel, requestedEffort} = record.provenance;
  if ((mode !== 'replay' && mode !== 'live') || !variants.includes(record.target)) {
    throw new Error('Unsupported benchmark, build or execution mode.');
  }
  const { baseline: base, candidate } = report;
  const manual = validate(baseline);
  // A rejected live plan is omitted from the report. The validation diagnostics remain as input issues.
  const checked = mode === 'replay' ? validate(replay) : validate(candidate.plan, {localIds:true});
  const request = mode === 'live' ? {model:requestedModel!, effort:requestedEffort!} : null;
  const expected = await provenance(mode, request, checked.plan ? hashJson(checked.plan) : null);
  if (!isDeepStrictEqual(expected, record.provenance)) {
    throw new Error('Unsupported benchmark provenance or inconsistent plan hash.');
  }
  if (!isDeepStrictEqual(manual.plan, base.plan) || !isDeepStrictEqual(checked.plan, candidate.plan)
    || !validRuns(base.runs) || !validRuns(candidate.runs)
    || (!candidate.plan && candidate.runs.length > 0)) {
    throw new Error('Invalid saved test plan or execution evidence.');
  }

  // Version 1 stores input issues as the prefix of the suite reasons, before derived trace findings.
  const sharedIssues = record.baseline.suiteReasons.slice(0, record.baseline.inputIssues);
  const candidateInputs = record.candidate.suiteReasons.slice(0, record.candidate.inputIssues);
  const plannerIssues = candidateInputs.slice(0, Math.max(0, candidateInputs.length - sharedIssues.length));
  if (sharedIssues.some(issue => !browserIssues.includes(issue))
    || (checked.plan ? plannerIssues.length !== 0 : plannerIssues.length === 0)
    || !isDeepStrictEqual(candidateInputs, [...plannerIssues, ...sharedIssues])) {
    throw new Error('Inconsistent run-level evidence.');
  }
  const baselineResult = evaluateSuite(record.target, manual.plan, manual.claims, base.runs, sharedIssues);
  const candidateResult = evaluateSuite(record.target, checked.plan, checked.claims, candidate.runs,
    candidateInputs, baselineResult.metrics);
  for (const [saved, computed] of [[base, baselineResult], [candidate, candidateResult]] as const) {
    if (!isDeepStrictEqual(saved.metrics, computed.metrics) || !isDeepStrictEqual(saved.build, computed.build)
      || !isDeepStrictEqual(saved.gate, computed.gate)) {
      throw new Error('Saved metrics, build status or gate contradict execution evidence.');
    }
  }
  if (!isDeepStrictEqual(report.comparison,
    compare(baselineResult.metrics, candidateResult.metrics, manual.plan, checked.plan))) {
    throw new Error('Saved comparison contradicts execution evidence.');
  }
}

export async function readRun(root: string, id: string): Promise<RunRecord> {
  if (!validRunId(id)) throw new Error('Invalid run ID. Use an ID from npm run history.');
  const path = join(root, id);
  await ensureDirectory(root);
  await ensureDirectory(path);
  const record: unknown = JSON.parse((await readRegular(join(path, 'record.json'))).toString('utf8'));
  if (!object(record) || record.schemaVersion !== reportVersion || record.runId !== id
    || typeof record.generatedAt !== 'string' || !Number.isFinite(Date.parse(record.generatedAt))
    || record.generatedAt !== new Date(record.generatedAt).toISOString() || !id.startsWith(stamp(record.generatedAt) + '-')
    || !validProvenance(record.provenance) || !label(record.browser) || !label(record.platform)
    || !syntheticName(record.target) || !validSummary(record.baseline) || !validSummary(record.candidate)
    || !object(record.files) || !hash(record.files.json) || !hash(record.files.html)) {
    throw new Error('Unsupported record schema or invalid or missing run metadata.');
  }
  const { baseline, candidate, files } = record as RunRecord;
  if (candidate.gate === 'READY FOR HUMAN REVIEW' && (baseline.evidence !== 'measured' || baseline.falsePositive)) {
    throw new Error('The run record contains a contradictory review gate.');
  }
  const [json, html] = await Promise.all(['report.json', 'report.html'].map(file => readRegular(join(path, file))));
  if (sha256(json) !== files.json || sha256(html) !== files.html) throw new Error('Report checksum mismatch.');
  const report: unknown = JSON.parse(json.toString('utf8'));
  let summary: RunRecord;
  try {
    summary = runRecord(report as Report, {json:files.json, html:files.html});
  } catch {
    throw new Error('Invalid report structure.');
  }
  if (!isDeepStrictEqual(summary, record)) throw new Error('Run metadata contradicts its JSON report.');
  const verified = record as RunRecord;
  await verifyEvidence(report as Report, verified);
  return verified;
}

export async function listRuns(root = historyRoot) {
  const ids = await readdir(root).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  const records: RunRecord[] = [];
  const skipped: string[] = [];
  for (const id of ids.filter(validRunId).sort().reverse()) {
    try {
      records.push(await readRun(root, id));
    } catch {
      skipped.push(id);
    }
  }
  return {records, skipped};
}
