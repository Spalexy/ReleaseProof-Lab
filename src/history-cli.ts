import { compareRuns } from './history-comparison.ts';
import { historyRoot, listRuns, readRun } from './history.ts';

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'list' && args.length === 0) {
    const {records, skipped} = await listRuns();
    if (records.length === 0) console.log('No complete local runs. Run npm run demo to create one.');
    else console.table(records.map(run => ({
      id:run.runId, utc:run.generatedAt, mode:run.provenance.mode, build:run.target,
      model:run.provenance.requestedModel ?? 'authored', effort:run.provenance.requestedEffort ?? '—',
      evidence:run.candidate.evidence, quality:run.candidate.status, gate:run.candidate.gate,
      mutation:`${run.candidate.detected.length}/${run.candidate.mutationDenominator}`,
    })));
    for (const id of skipped) console.error(`Skipped incomplete, invalid or unsupported run: ${id}`);
  } else if (command === 'compare' && args.length === 2) {
    const [left, right] = await Promise.all(args.map(id => readRun(historyRoot, id)));
    const result = compareRuns(left, right);
    console.log(`Left:  ${left.runId}\nRight: ${right.runId}`);
    for (const note of result.notes) console.log(note);
    console.log(result.comparable ? 'Comparable recorded runs. Delta is right minus left.' : 'Runs are not comparable. Deltas are unavailable.');
    for (const reason of result.reasons) console.log(`- ${reason}`);
    console.table(result.rows);
    console.table(result.seedRows);
  } else {
    throw new Error('Usage: npm run history or npm run compare -- <left-run-id> <right-run-id>');
  }
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  const detail = code === 'ENOENT' ? 'Run not found or incomplete.'
    : code === 'ELOOP' ? 'History must contain regular files.' : error instanceof SyntaxError ? 'Invalid history JSON.'
      : code ? 'Unable to read local history.' : (error as Error).message;
  console.error(detail);
  process.exitCode = 1;
}
