#!/usr/bin/env node
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { promptText } from './normalize.js';
import { createBench, type Options } from './server.js';
import { records } from './store.js';
import { fetchTokenizer } from './tokenizer.js';

const help = `mors-bench-endpoint serve [--host 127.0.0.1] [--port 8642] [--out captures.jsonl]
  [--mode scripted|echo|proxy] [--script path.jsonl] [--echo text]
  [--upstream URL --upstream-key-env VAR] [--lanes bench-main=main,bench-aux=aux]
  [--tokenizer hf-id-or-directory]
mors-bench-endpoint inspect captures.jsonl
mors-bench-endpoint fetch-tokenizer hf-id`;

async function inspect(file: string) {
  const totals = new Map<string, { calls: number; chars: number; estimated: number; tokens: number }>();
  let seq = -1,
    last = '',
    errors = 0,
    upstreamErrors = 0,
    total = 0;
  for await (const { record } of records(file)) {
    total++;
    if (record.status === 'error' || record.status === 'unscripted') errors++;
    if (record.status === 'proxied' && Number(record.response.http_status) >= 400) {
      upstreamErrors++;
      errors++;
    }
    if (!record.call) continue;
    const lane = totals.get(record.lane) ?? { calls: 0, chars: 0, estimated: 0, tokens: 0 };
    lane.calls++;
    lane.chars += record.size.characters;
    lane.estimated += record.size.estimated_tokens;
    lane.tokens += record.size.tokens ?? NaN;
    totals.set(record.lane, lane);
    if (record.seq > seq) {
      seq = record.seq;
      last = promptText(record.request.normalized);
    }
  }
  const count = (n: number, label: string) => `${n} ${label}${n === 1 ? '' : 's'}`;
  console.log(
    `${count(total, 'record')}, ${count(errors, 'error')} (${count(upstreamErrors, 'upstream HTTP error')})`,
  );
  for (const [name, lane] of totals) {
    const tokens = Number.isFinite(lane.tokens) ? `, ${lane.tokens} tokenizer tokens` : '';
    console.log(
      `${name}  ${count(lane.calls, 'call')}, ${count(lane.chars, 'character')}, ~${count(lane.estimated, 'token')}${tokens}`,
    );
  }
  if (seq >= 0) console.log('Last prompt\n' + last.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''));
}

function laneMap(value: string) {
  const entries = value.split(',').map((pair) => pair.split('='));
  if (entries.some((pair) => pair.length !== 2)) throw new Error('Invalid lanes');
  return Object.fromEntries(entries);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || args.includes('--help')) return console.log(help);
  if (command === 'inspect' && args.length === 1) return inspect(args[0]!);
  if (command === 'fetch-tokenizer' && args.length === 1) return fetchTokenizer(args[0]!);
  if (command !== 'serve') throw new Error('Unknown command');
  const { values } = parseArgs({
    args,
    options: {
      port: { type: 'string', default: '8642' },
      host: { type: 'string', default: '127.0.0.1' },
      mode: { type: 'string', default: 'scripted' },
      out: { type: 'string' },
      script: { type: 'string' },
      echo: { type: 'string' },
      lanes: { type: 'string' },
      tokenizer: { type: 'string' },
      upstream: { type: 'string' },
      'upstream-key-env': { type: 'string' },
    },
  });
  const { mode, port, host } = values;
  if (!/^\d+$/.test(port) || Number(port) > 65535 || !host.trim()) throw new Error('Invalid bind address');
  if (mode !== 'scripted' && mode !== 'echo' && mode !== 'proxy') throw new Error('Invalid mode');
  const options: Options = { mode };
  if (values.out !== undefined) options.out = values.out;
  if (values.script !== undefined) options.script = readFileSync(values.script, 'utf8');
  if (values.echo !== undefined) options.echo = values.echo;
  if (values.lanes !== undefined) options.lanes = laneMap(values.lanes);
  if (values.tokenizer !== undefined) options.tokenizer = values.tokenizer;
  if (values.upstream !== undefined) options.upstream = values.upstream;
  if (values['upstream-key-env'] !== undefined) options.upstreamKeyEnv = values['upstream-key-env'];
  const server = await createBench(options);
  server.listen(Number(port), host);
  await once(server, 'listening');
  const address = server.address();
  if (address && typeof address === 'object') {
    console.log(`MORS Bench (${mode}) listening on ${address.address}:${address.port}`);
  }
}

main().catch((err: unknown) => {
  const safe =
    /^(Invalid (script JSON|regex|rule|tokenizer id|mode|lanes|bind address)|Expected a mors\.bench\.script|Tokenizer missing|Cannot fetch tokenizer|Missing upstream key|Expected HTTP)/;
  const message =
    err instanceof Error && safe.test(err.message)
      ? err.message
      : 'Check command arguments, script, capture file, proxy environment and port. See --help.';
  console.error('MORS Bench failed. ' + message);
  process.exitCode = 1;
});
