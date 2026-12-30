#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { RunnerError } from '@mors-rp/bench-runner';
import { analyze, markdown, MetricsError } from './metrics.js';

const help =
  'Usage: mors-bench-metrics RUN.jsonl [--expect checks.json] [--format markdown|json] [--out FILE]\n' +
  'Read a Runner journal offline. Defaults to Markdown, or JSON for an output ending in .json.\n';

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string' },
      expect: { type: 'string' },
      format: { type: 'string' },
    },
  });
  if (values.help) {
    process.stdout.write(help);
    return;
  }
  const format = values.format ?? (values.out?.endsWith('.json') ? 'json' : 'markdown');
  if (
    positionals.length !== 1 ||
    !['json', 'markdown'].includes(format) ||
    values.out === '' ||
    values.expect === ''
  )
    throw new MetricsError(help.trim());
  let expected: unknown;
  if (values.expect) {
    const text = readFileSync(values.expect, 'utf8');
    try {
      expected = JSON.parse(text);
    } catch {
      throw new MetricsError('Invalid expectations JSON');
    }
  }
  const report = await analyze(positionals[0]!, expected);
  const output = format === 'json' ? JSON.stringify(report, null, 2) + '\n' : markdown(report);
  if (!values.out) {
    process.stdout.write(output);
    return;
  }
  mkdirSync(dirname(values.out), { recursive: true, mode: 0o700 });
  writeFileSync(values.out, output, { flag: 'wx', mode: 0o600 });
}

main().catch((e) => {
  const message =
    e instanceof MetricsError || e instanceof RunnerError
      ? e.message
      : e.code === 'EEXIST'
        ? 'Output already exists'
        : e.code?.startsWith('ERR_PARSE_ARGS')
          ? help.trim()
          : 'Cannot analyze journal or write output (' + (e.code ?? 'unknown error') + ')';
  console.error(message);
  process.exitCode = 1;
});
