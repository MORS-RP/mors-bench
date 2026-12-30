#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { prepare, collect, JudgeError } from './judge.js';

const help = `Usage: mors-bench-judge prepare RUN.jsonl --out NEW_DIR [--judges N] [--scenario ID ...]
       mors-bench-judge collect --key FILE.judge-key.json FILE.ballot.json ... --out FILE.jury.json
Send one HTML file from sheets/ to each reviewer. Never distribute the organizer key.
`;
function json(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new JudgeError('Cannot read JSON input');
  }
}
function save(file: string, value: string | object) {
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
}
async function main() {
  const {
    positionals: [cmd, ...files],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string' },
      judges: { type: 'string' },
      key: { type: 'string' },
      scenario: { type: 'string', multiple: true },
    },
  });
  if (v.help) {
    process.stdout.write(help);
    return;
  }
  if (!v.out || Object.values(v).includes('')) throw new JudgeError(help);
  if (cmd === 'prepare' && files.length === 1 && !v.key) {
    const { key, sheets } = await prepare(files[0]!, {
      judges: Number(v.judges ?? '1'),
      ...(v.scenario && { scenarios: v.scenario }),
    });
    mkdirSync(dirname(v.out), { mode: 0o700, recursive: true });
    mkdirSync(v.out, { mode: 0o700 });
    save(join(v.out, 'private.judge-key.json'), key);
    const folder = join(v.out, 'sheets');
    mkdirSync(folder, { mode: 0o700 });
    for (const file of sheets) save(join(folder, file.filename), file.html);
    console.log(JSON.stringify({ sheets: sheets.length, replies_per_sheet: key.packets[0]!.items.length }));
  } else if (cmd === 'collect' && v.key && files.length && !v.scenario && !v.judges) {
    const result = collect(json(v.key), files.map(json));
    mkdirSync(dirname(v.out), { mode: 0o700, recursive: true });
    save(v.out, result);
    console.log(
      JSON.stringify({
        received: result.received,
        assigned: result.assigned,
        rated: result.items.filter((i) => i.votes.length).length,
      }),
    );
  } else throw new JudgeError(help);
}
main().catch((e) => {
  console.error(
    e instanceof JudgeError
      ? e.message
      : e.code === 'EEXIST'
        ? 'Output already exists'
        : e.code?.startsWith('ERR_PARSE_ARGS')
          ? help
          : 'Cannot process judging files. Check the journal and output path.',
  );
  process.exitCode = 1;
});
