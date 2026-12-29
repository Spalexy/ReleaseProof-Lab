import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
export const defaultModel = 'gpt-6-luna';

async function prepare(schema: object) {
  const directory = resolve('.releaseproof', 'empty');
  const schemaPath = resolve('.releaseproof', 'plan.schema.json');
  const content = JSON.stringify(schema);
  if (await readFile(schemaPath, 'utf8').catch(() => '') !== content) {
    await mkdir(directory, { recursive: true });
    await writeFile(schemaPath, content);
  }
  return { directory, schemaPath };
}

const timeoutMs = 75_000;
type Progress = (message: string) => void;

export async function requestCodexPlan(prompt: string, schema: object, requestedModel: string, progress?: Progress, effort: 'low' | 'medium' = 'low'): Promise<unknown> {
  progress?.('Checking Codex CLI authentication');
  const { directory, schemaPath } = await prepare(schema);
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  const auth = await command(['login', 'status'], directory, env);
  if (!auth.output.includes('Logged in using ChatGPT') && !auth.diagnostics.includes('Logged in using ChatGPT')) {
    throw new Error('Live mode requires an existing ChatGPT Codex CLI login.');
  }
  const requestTimeout = effort === 'medium' ? 120_000 : timeoutMs;
  progress?.(`Waiting for a test plan from Codex (${requestedModel} / ${effort}) · request timeout ${requestTimeout / 1000}s`);
  const { output } = await command([
    '--ask-for-approval', 'never', '--disable', 'shell_tool', 'exec',
    '--web-search', 'disabled', '--no-read-memories', '--no-subagents',
    '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
    '--skip-git-repo-check', '--model', requestedModel, '--effort', effort,
    '--output-schema', schemaPath, '--color', 'never', '-',
  ], directory, env, prompt, requestTimeout);
  return JSON.parse(output.trim()) as unknown;
}

function command(args: string[], cwd: string, env: NodeJS.ProcessEnv, input = '', timeout = timeoutMs) {
  return new Promise<{ output: string; diagnostics: string }>((finish, reject) => {
    const child = spawn('codex', args, { cwd, env, timeout, killSignal: 'SIGKILL' });
    const limit = 128_000;
    let output = '';
    let diagnostics = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      if (output.length > limit) child.kill('SIGKILL');
    });
    child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-limit); });
    child.stdin.on('error', () => {}); // Early exits are handled below.
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0 && output.length <= limit) {
        finish({ output, diagnostics });
        return;
      }
      const detail = diagnostics.split('\n').findLast(line => /ERROR|error:|Operation not permitted/i.test(line));
      reject(new Error(`Codex exited with ${code ?? signal ?? 'unknown status'}${detail ? ': ' + detail.slice(0, 420) : '.'}`));
    });
    child.stdin.end(input);
  });
}
