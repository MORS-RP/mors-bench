import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect, parseSuite, plan, runSuite, transcripts } from '../dist/runner.js';
import { bench, close, listen } from '../../endpoint/test/helpers.mjs';

const load = (name) =>
  JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'));
const records = (file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const reply = (text) => ({
  choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
});

async function local(handler, check) {
  const dir = mkdtempSync(join(tmpdir(), 'bench-runner-'));
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    await handler(req.url, JSON.parse(body), res);
  });
  const base = await listen(server);
  const suite = load('endpoint');
  suite.models[0].base_url = base;
  try {
    await check(suite, join(dir, 'run.jsonl'));
  } finally {
    await close(server);
    rmSync(dir, { recursive: true, force: true });
  }
}

test('plan validates the complete suite before generation; no arbitrary URLs or request overrides', () => {
  assert.deepEqual(plan(parseSuite(load('harbor-pilot'))), { conversations: 6, turns: 30 });
  assert.deepEqual(plan(parseSuite(load('ollama'))), { conversations: 2, turns: 4 });
  for (const change of [
    (s) => s.models.push(s.models[0]),
    (s) => s.scenarios.push(s.scenarios[0]),
    (s) => s.seeds.push(s.seeds[0]),
    (s) => (s.seeds = [-1]),
    (s) => (s.models = []),
    (s) => (s.scenarios[0].turns = [' ']),
    (s) => (s.scenarios[0].turns = []),
    (s) => (s.models[0].params = { messages: [] }),
    (s) => (s.models[0].params = { stream: true }),
    (s) => (s.models[0].params = { api_key: 'secret' }),
    (s) => (s.models[0].think = true),
    (s) => (s.models[0].context_tokens = 1),
    (s) => (s.timeout_ms = 0),
    ...[
      'https://example.net',
      'http://user:pw@localhost',
      'http://localhost:90000',
      'http://localhost/api',
      'http://127.0.0.1/?key=abc',
      'http://localhost.evil.test',
      'file:///path',
      'http://127.0.0.1/v1#foo',
    ].map((url) => (s) => (s.models[0].base_url = url)),
  ]) {
    const suite = load('endpoint');
    change(suite);
    assert.throws(() => parseSuite(suite));
  }
});

test('real Bench endpoint receives isolated history per model, scenario and seed', async () => {
  await bench({ mode: 'echo', echo: '⚓ Echo' }, async ({ base, dir, captures }) => {
    const suite = load('endpoint');
    suite.models[0].base_url = base + '/v1/';
    suite.models[0].params = { temperature: 0.6, stop: ['END'] };
    suite.models.push({ ...suite.models[0], id: 'alternate', model: 'bench-aux' });
    suite.seeds = [0, 29];
    suite.scenarios.push({ id: 'second', turns: ['Another scene'] });
    const out = join(dir, 'nested', 'run.jsonl');
    const summary = await runSuite(suite, { out });
    assert.deepEqual(summary, {
      conversations: 8,
      turns: 12,
      completed: 8,
      failed: 0,
      pending: 0,
      successful_turns: 12,
      failed_attempts: 0,
    });
    assert.deepEqual(await inspect(out), summary);
    const [header, ...turns] = records(out);
    assert.deepEqual(header.suite, suite);
    assert.equal(header.format, 'mors.bench.run');
    if (process.platform !== 'win32') assert.equal(statSync(out).mode & 0o077, 0);
    const sent = captures().map((c) => JSON.parse(c.request.raw));
    assert.equal(sent.length, 12);
    assert.deepEqual(
      sent.map((r) => [r.model, r.seed, r.messages.length]),
      ['bench-main', 'bench-aux'].flatMap((m) => [
        [m, 0, 2],
        [m, 0, 4],
        [m, 29, 2],
        [m, 29, 4],
        [m, 0, 1],
        [m, 29, 1],
      ]),
    );
    assert.equal(sent[1].temperature, 0.6);
    assert.deepEqual(sent[1].stop, ['END']);
    assert.equal(sent[1].max_tokens, 64);
    assert.equal(sent[1].stream, false);
    assert.deepEqual(sent[1].messages[2], { role: 'assistant', content: '⚓ Echo' });
    assert.equal(turns[1].result.assistant, '⚓ Echo');
    assert.equal(turns[1].result.finish_reason, 'stop');
    const chats = await transcripts(out);
    assert.equal(chats.length, 8);
    assert.deepEqual(chats[0].messages, [...sent[1].messages, { role: 'assistant', content: '⚓ Echo' }]);
    assert.equal(typeof turns[1].result.prompt_tokens, 'number');
    assert.deepEqual(await runSuite(suite, { out, resume: true }), summary);
    assert.equal(captures().length, 12);
    await assert.rejects(runSuite(suite, { out }), { code: 'EEXIST' });
  });
});

test('native Ollama options, usage, length stop and private thinking', async () => {
  const sent = [];
  await local(
    (url, body, res) => {
      sent.push({ url, body });
      res.end(
        JSON.stringify({
          model: 'actual',
          done: true,
          done_reason: 'length',
          prompt_eval_count: 21,
          eval_count: 7,
          message: { role: 'assistant', content: 'Yes', thinking: 'hidden' },
        }),
      );
    },
    async (suite, out) => {
      const model = suite.models[0];
      model.api = 'ollama.chat';
      model.base_url += '/api/';
      model.think = false;
      model.context_tokens = 4096;
      model.params = { min_p: 0.15 };
      await runSuite(suite, { out });
      assert.equal(sent[0].url, '/api/chat');
      assert.deepEqual(sent[0].body.options, { num_ctx: 4096, seed: 17, min_p: 0.15, num_predict: 64 });
      assert.equal(sent[0].body.think, false);
      assert.equal(sent[0].body.stream, false);
      assert.ok(!JSON.stringify(sent).includes('hidden'));
      assert.ok(!readFileSync(out, 'utf8').includes('hidden'));
      assert.deepEqual(records(out)[1].result, {
        status: 'ok',
        assistant: 'Yes',
        reported_model: 'actual',
        finish_reason: 'length',
        prompt_tokens: 21,
        completion_tokens: 7,
      });
    },
  );
});

test('a failed turn stops only that conversation; resume uses stored replies without regenerating', async () => {
  const calls = [];
  await local(
    (url, body, res) => {
      calls.push(body);
      if (calls.length === 2) return res.writeHead(503).end('private upstream diagnostic');
      res.end(JSON.stringify(reply('reply ' + calls.length)));
    },
    async (suite, out) => {
      suite.seeds = [1, 2];
      const summary = await runSuite(suite, { out });
      assert.equal(summary.failed, 1);
      assert.equal(summary.completed, 1);
      const [failed] = await transcripts(out);
      assert.equal(failed.failure.http_status, 503);
      assert.deepEqual(failed.messages, calls[1].messages);
      assert.equal(calls.length, 4);
      assert.doesNotMatch(readFileSync(out, 'utf8'), /private upstream/);
      const rows = records(out);
      assert.deepEqual(rows[2].result, { status: 'error', error: 'http', http_status: 503 });
      assert.equal(rows[1].result.completion_tokens, null);
      writeFileSync(out, readFileSync(out, 'utf8').trimEnd());
      const resumed = await runSuite(suite, { out, resume: true });
      assert.equal(resumed.failed_attempts, 1);
      assert.equal(resumed.failed, 0);
      assert.equal(resumed.completed, 2);
      assert.deepEqual(calls[4], calls[1]);
      assert.equal(calls.length, 5);
      const [fixed] = await transcripts(out);
      assert.equal(fixed.status, 'complete');
      assert.deepEqual(fixed.messages, [...calls[1].messages, { role: 'assistant', content: 'reply 5' }]);
      assert.deepEqual(await inspect(out), resumed);
      const changed = structuredClone(suite);
      changed.models[0].max_tokens++;
      await assert.rejects(runSuite(changed, { out, resume: true }), /different suite/);
      for (const tampered of [
        [...rows, rows[1]],
        [rows[0], rows[2]],
        [{ ...rows[0], runner_version: 'other' }],
        [rows[0], { ...rows[1], user: 'different' }],
        [rows[0], { ...rows[1], result: {} }],
      ]) {
        const bad = tampered.map((r) => JSON.stringify(r)).join('\n');
        writeFileSync(out, bad);
        await assert.rejects(runSuite(suite, { out, resume: true }));
        assert.equal(readFileSync(out, 'utf8'), bad);
      }
      writeFileSync(out, '{"incomplete');
      await assert.rejects(runSuite(suite, { out, resume: true }), /Broken JSON/);
      assert.equal(calls.length, 5);
    },
  );
});

test('invalid HTTP 200 responses and redirects never enter the conversation', async () => {
  let n = 0;
  await local(
    (url, body, res) => {
      n++;
      if (n === 1) return res.writeHead(307, { location: '/elsewhere' }).end();
      if (n === 2) return res.end('not json');
      if (n === 3) return res.end(JSON.stringify(reply('  ')));
      if (n === 4) return res.end('{"choices":[]}');
      res.end('{"done":false,"message":{"role":"assistant","content":"partial"}}');
    },
    async (suite, out) => {
      for (const id of ['b', 'c', 'd', 'e']) suite.models.push({ ...suite.models[0], id });
      suite.models.at(-1).api = 'ollama.chat';
      assert.equal((await runSuite(suite, { out })).failed, 5);
      assert.equal(n, 5);
      const errors = records(out)
        .slice(1)
        .map((r) => r.result.error);
      assert.deepEqual(errors, ['http', ...Array(4).fill('invalid_response')]);
    },
  );
});

test('timeout covers stalled response bodies', async () => {
  await local(
    (url, body, res) => res.write('{'),
    async (suite, out) => {
      suite.timeout_ms = 150;
      assert.equal((await runSuite(suite, { out })).failed, 1);
      assert.equal(records(out)[1].result.error, 'timeout');
    },
  );
});

test('abort checkpoints the interrupted turn; concurrent runs cannot share a result file', async () => {
  const keyboard = new AbortController();
  const started = new AbortController();
  await local(
    (url, body, res) => {
      if (!started.signal.aborted) started.abort();
      else res.end(JSON.stringify(reply('Welcome')));
    },
    async (suite, out) => {
      const ready = once(started.signal, 'abort');
      const run = runSuite(suite, { out, signal: keyboard.signal });
      await ready;
      await assert.rejects(runSuite(suite, { out, resume: true }), /locked/);
      keyboard.abort();
      assert.equal((await run).failed, 1);
      assert.equal(records(out)[1].result.error, 'interrupted');
      assert.equal((await runSuite(suite, { out, resume: true })).completed, 1);
    },
  );
});
