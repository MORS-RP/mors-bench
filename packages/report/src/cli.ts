#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { analyze, MetricsError } from '@mors-rp/bench-metrics';
import { renderReport, renderBatch, ReportError } from './report.js';

const help = `Usage: mors-bench-report RUN.jsonl|METRICS.json [--expect FILE] --out FILE.html
       [--title TITLE] [--author NAME] [--scenario ID ...] [--jury FILE.jury.json]
       mors-bench-report INPUT [--expect FILE] [--jury FILE.jury.json] --participants FILE.json --out NEW_DIRECTORY
Use --expect only with a Runner journal. Reports are written locally in English.
`;
function json(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new ReportError('Cannot read JSON input');
  }
}
function save(path: string, html: string) {
  writeFileSync(path, html, { mode: 0o600, flag: 'wx' });
}
async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      title: { type: 'string' },
      author: { type: 'string' },
      scenario: { type: 'string', multiple: true },
      participants: { type: 'string' },
      expect: { type: 'string' },
      jury: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (v.help) {
    process.stdout.write(help);
    return;
  }
  const path = positionals[0];
  if (
    !path ||
    positionals.length !== 1 ||
    !v.out ||
    Object.values(v).includes('') ||
    (v.participants && (v.title || v.author || v.scenario))
  )
    throw new ReportError(help);
  const fromMetrics = /\.json$/i.test(path);
  if (fromMetrics && v.expect) throw new ReportError('Use --expect with the original Runner journal');
  const metrics = fromMetrics ? json(path) : await analyze(path, v.expect ? json(v.expect) : undefined);
  const feedback = v.jury ? json(v.jury) : undefined;
  if (v.participants) {
    const files = renderBatch(metrics, json(v.participants), feedback);
    mkdirSync(dirname(v.out), { mode: 0o700, recursive: true });
    mkdirSync(v.out, { mode: 0o700 });
    for (const file of files) save(join(v.out, file.filename), file.html);
    console.log(JSON.stringify({ reports: files.length }));
  } else {
    const html = renderReport(
      metrics,
      {
        ...(v.author && { author: v.author }),
        ...(v.title && { title: v.title }),
        ...(v.scenario && { scenarios: v.scenario }),
      },
      feedback,
    );
    mkdirSync(dirname(v.out), { mode: 0o700, recursive: true });
    save(v.out, html);
    console.log(JSON.stringify({ reports: 1 }));
  }
}
main().catch((e) => {
  const message =
    e instanceof ReportError || e instanceof MetricsError
      ? e.message
      : e.code === 'EEXIST'
        ? 'Output already exists'
        : e.code?.startsWith('ERR_PARSE_ARGS')
          ? help
          : 'Cannot generate report. Check the journal and output path.';
  console.error(message);
  process.exitCode = 1;
});
