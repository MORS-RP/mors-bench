#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { dirname, resolve } from 'node:path';
import {
  inspect,
  parseSuite,
  validateSuite,
  RunnerError,
  runSuite,
  transcripts,
  exportTraces,
} from './runner.js';

const help = [
  'mors-bench-runner plan suite.json',
  'mors-bench-runner run suite.json --out results.jsonl [--resume]',
  'mors-bench-runner inspect results.jsonl [--transcripts]',
  'mors-bench-runner export-traces results.jsonl --out new-directory',
  'Local endpoints only. Results include prompts and replies. Keep them private.',
].join('\n');

async function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('--help')) return console.log(help);
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: { out: { type: 'string' }, resume: { type: 'boolean' }, transcripts: { type: 'boolean' } },
  });
  const [command, file] = positionals;
  if (
    positionals.length !== 2 ||
    !file ||
    (command !== 'inspect' && values.transcripts) ||
    (command !== 'run' && values.resume) ||
    (command === 'run' || command === 'export-traces' ? !values.out : values.out !== undefined) ||
    !['run', 'inspect', 'plan', 'export-traces'].includes(command!)
  )
    throw new RunnerError('Check command arguments. See --help.');
  if (command === 'inspect')
    return console.log(
      JSON.stringify(values.transcripts ? await transcripts(file) : await inspect(file), null, 2),
    );
  if (command === 'export-traces') return console.log(JSON.stringify(await exportTraces(file, values.out!)));
  const suite = parseSuite(JSON.parse(readFileSync(file, 'utf8')));
  const baseDir = dirname(resolve(file));
  if (command === 'plan') return console.log(JSON.stringify(await validateSuite(suite, baseDir), null, 2));

  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const summary = await runSuite(suite, {
      out: values.out!,
      baseDir,
      resume: !!values.resume,
      signal: controller.signal,
      onTurn({ model_id, scenario_id, seed, turn, result }) {
        const status =
          result.status === 'ok' ? 'ok' : result.error + (result.http_status ? ' ' + result.http_status : '');
        console.error([model_id, scenario_id, seed, turn, status].join(' '));
      },
    });
    console.log(JSON.stringify(summary, null, 2));
    if (controller.signal.aborted) process.exitCode = 130;
    else if (summary.failed || summary.pending) process.exitCode = 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

main().catch((error: unknown) => {
  const code = (error as NodeJS.ErrnoException).code;
  const message =
    error instanceof RunnerError
      ? error.message
      : code === 'EEXIST'
        ? 'Output exists. Choose a new file or use --resume.'
        : code === 'ENOENT'
          ? 'Input or resume file not found.'
          : error instanceof SyntaxError
            ? 'Invalid JSON in suite.'
            : 'Check arguments, files and permissions. See --help.';
  console.error('Runner failed. ' + message);
  process.exitCode = 1;
});
