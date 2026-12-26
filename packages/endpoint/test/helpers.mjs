import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { createBench } from '../dist/server.js';

export const header = { format: 'mors.bench.script', version: '0.1' };
export const script = [
  header,
  {
    match: {},
    repeat: true,
    reply: {
      text: 'Hi 👋!',
      reasoning: 'OK',
      finish: 'length',
      usage: { prompt_tokens: 7, completion_tokens: 3 },
      stream: { chunk_size: 1 },
    },
  },
];

export function validate(name) {
  const file = new URL('../schemas/' + name + '.schema.json', import.meta.url);
  const check = new Ajv().compile(JSON.parse(readFileSync(file, 'utf8')));
  return (record) => {
    assert.ok(check(record), JSON.stringify(check.errors));
    return record;
  };
}

const check = validate('capture');
export const read = (out) =>
  readFileSync(out, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((s) => check(JSON.parse(s)));

export async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

export async function close(server) {
  const done = once(server, 'close');
  server.close();
  server.closeAllConnections?.();
  await done;
}

export async function bench(options, checkTest) {
  const dir = mkdtempSync(join(tmpdir(), 'bench-'));
  const out = join(dir, 'capture.jsonl');
  let server;
  try {
    server = await createBench({ out, ...options });
    const base = await listen(server);
    const get = (path) => fetch(base + path);
    const post = (path, data, headers = {}) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof data === 'string' ? data : JSON.stringify(data),
      });
    await checkTest({ base, out, dir, get, post, captures: () => read(out) });
  } finally {
    if (server?.listening) await close(server);
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function events(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const raw = await response.text();
  assert.ok(raw.endsWith('\n\n'));
  return raw
    .trimEnd()
    .split('\n\n')
    .map((frame) => {
      const lines = frame.split('\n');
      const data = lines.at(-1);
      assert.ok(data.startsWith('data: '));
      return {
        event: lines.length > 1 ? lines[0].slice(7) : undefined,
        data: data === 'data: [DONE]' ? '[DONE]' : JSON.parse(data.slice(6)),
      };
    });
}
