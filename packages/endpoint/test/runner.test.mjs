import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bench, header, validate, listen, close } from './helpers.mjs';
import { createBench } from '../dist/server.js';
import { Session } from '../dist/script.js';

const rule = (match, text, repeat = false) => ({ match, reply: { text }, repeat });
const line = (obj) => JSON.stringify(obj);
const chat = (text, model = 'bench-main') => ({
  model,
  messages: [
    { role: 'user', content: 'Summarise earlier' },
    { role: 'user', content: [{ type: 'text', text }] },
    { role: 'assistant', content: 'Summarise later' },
  ],
});

test('schema validates sample lines and parser rejects malformed headers, rules and regex', () => {
  const valid = validate('script');
  const raw = readFileSync(new URL('../examples/tavern.jsonl', import.meta.url), 'utf8');
  for (const row of raw.trim().split('\n')) valid(JSON.parse(row));
  assert.doesNotThrow(() => new Session('demo', raw));
  for (const bad of [
    '',
    '{',
    [header, header],
    [{ ...header, version: '1' }],
    [header, rule({ call: 0 }, 'bad')],
    [header, rule({ regex: '[' }, 'bad')],
    [header, { match: {}, reply: { text: '', stream: { chunk_size: 0 } } }],
  ])
    assert.throws(() => new Session('bad', bad));
});

test('prefix before model, per-lane counters, last user only, regex, repeat and unscripted errors', () =>
  bench(
    {
      lanes: { writer: 'main', summary: 'aux' },
      script: [
        header,
        rule({ lane: 'aux', contains: 'Summarise', regex: 'here$' }, 'summary'),
        rule({ call: 1, lane: 'main' }, 'intro'),
        rule({ lane: 'main', contains: 'bell' }, 'ring', true),
        rule({ lane: 'aux', call: 1 }, 'first aux'),
      ],
    },
    async ({ post, captures }) => {
      const call = async (input, prefix = '') => {
        const response = await post(prefix + '/v1/chat/completions', input);
        return (await response.json()).choices?.[0].message.content ?? response.status;
      };
      assert.equal(await call(chat('hello', 'summary')), 'first aux');
      assert.equal(await call(chat('bell', 'summary'), '/main'), 'intro');
      assert.equal(await call(chat('Summarise here', 'writer'), '/aux'), 'summary');
      assert.equal(await call(chat('Summarise here', 'summary')), 500);
      assert.equal(await call(chat('bell')), 'ring');
      assert.equal(await call(chat('bell')), 'ring');
      assert.equal(await call(chat('hello')), 500);
      const rows = captures();
      assert.deepEqual(
        rows.map((row) => row.call),
        [1, 1, 2, 3, 2, 3, 4],
      );
      assert.deepEqual(
        rows.map((row) => row.response.rule),
        [4, 2, 1, undefined, 3, 3, undefined],
      );
      assert.equal(rows[3].status, 'unscripted');
      assert.equal(rows[6].response.http_status, 500);
    },
  ));

test('control plane accepts inline JSONL, arrays and paths, resets counters and keeps runs separate', () =>
  bench({}, async ({ get, post, dir, captures, out }) => {
    const path = join(dir, 'session.jsonl');
    const script = [{ ...header, on_exhausted: 'repeat_last' }, rule({ contains: 'start' }, 'A')];
    writeFileSync(path, script.map(line).join('\n'));
    const control = async (path, data) => (await (await post('/_bench/' + path, data)).json()).session;
    const generate = async (prompt, prefix = '') =>
      (await (await post(prefix + '/completion', { prompt })).json()).content;
    assert.equal((await (await get('/_bench/health')).json()).ok, true);
    assert.equal(await control('session', { name: 'one', script_path: path }), 'one');
    assert.equal(await generate('start\nhere'), 'A');
    assert.equal(await generate('whatever'), 'A');
    assert.equal(await generate('whatever', '/aux'), undefined);
    const invalid = await post('/_bench/session', { name: 'bad', script: 'oops' });
    assert.equal(invalid.status, 400);
    assert.equal((await (await get('/_bench/health')).json()).session, 'one');
    const reset = await control('reset', {});
    assert.ok(reset && reset !== 'one');
    assert.equal(await generate('start'), 'A');
    assert.equal(await control('session', { name: 'two', script: [header, rule({}, 'B')] }), 'two');
    assert.equal(await generate('start'), 'B');
    assert.equal(await control('session', { name: 'three', script: script.map(line).join('\n') }), 'three');
    assert.equal(await generate('start'), 'A');
    const rows = captures();
    assert.deepEqual(
      rows.map((r) => r.call),
      [1, 2, 1, 1, 1, 1],
    );
    const response = await get('/_bench/captures?session=one');
    assert.match(response.headers.get('content-type'), /ndjson/);
    assert.deepEqual(
      (await response.text())
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s)),
      rows.slice(0, 3),
    );
    assert.deepEqual(JSON.parse(await (await get('/_bench/captures')).text()), rows.at(-1));
    assert.equal(await (await get('/_bench/captures?session=missing')).text(), '');
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const summary = execFileSync(process.execPath, [cli, 'inspect', out], { encoding: 'utf8' });
    assert.match(summary, /main +5 calls/);
    assert.match(summary, /aux +1 calls/);
    assert.match(summary, /Last prompt\nstart/);
  }));

test('raw body, allow-listed headers, query omission, CLI privacy, recorded 404 and bad JSON', () =>
  bench({ mode: 'echo', echo: 'fixed' }, async ({ post, get, captures, out }) => {
    const raw = ' { "prompt" : "🔎a", "tools": [], "response_format": { "type": "json_object" } }\n';
    const headers = {
      authorization: 'Bearer do-not-store',
      'x-api-key': 'sensitive-key',
      cookie: 'sensitive-cookie',
      'user-agent': 'Bench test',
      'anthropic-version': 'v-test',
      'x-hidden': 'sensitive-data',
    };
    const response = await post('/v1/completions', raw, headers);
    assert.equal((await response.json()).choices[0].text, 'fixed');
    const missing = await post('/nope?key=sensitive-query', 'not json', headers);
    assert.equal(missing.status, 404);
    assert.match((await missing.json()).error.message, /Unknown/);
    assert.equal((await get('/_bench/nothing')).status, 404);
    assert.equal((await post('/v1/messages', '{', headers)).status, 400);
    await post(
      '/completion',
      { prompt: 'do-not-store', api_key: 'sensitive-body', authorization: 'sensitive-auth' },
      headers,
    );
    const rows = captures();
    assert.equal(rows[0].status, 'echo');
    assert.equal(rows[0].request.raw, raw);
    assert.deepEqual(rows[0].size, { characters: 2, estimated_tokens: 1 });
    assert.deepEqual(rows[0].request.headers, {
      'content-type': 'application/json',
      'user-agent': 'Bench test',
      'anthropic-version': 'v-test',
    });
    assert.equal(rows[1].api, 'unknown');
    assert.equal(rows[1].request.raw, 'not json');
    assert.equal(rows[2].status, 'error');
    assert.equal(rows[3].request.raw, '{');
    await post('/completion', { model: 'bench-main', prompt: 'short' }, { authorization: 'Bearer bench' });
    assert.equal(captures().at(-1).request.normalized.params.model, 'bench-main');
    const rawFile = readFileSync(out, 'utf8');
    assert.doesNotMatch(rawFile, /sensitive-|do-not-store|Bearer/);
    assert.equal(await (await get('/_bench/captures')).text(), rawFile);
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const summary = execFileSync(process.execPath, [cli, 'inspect', out], { encoding: 'utf8' });
    assert.doesNotMatch(summary, /sensitive-|do-not-store|Bearer/);
  }));

test('receipt sequence persists across restart and concurrent streams stay in their original session', () =>
  bench(
    {
      script: [
        header,
        { match: {}, reply: { text: 'slow', stream: { ttft_ms: 100, delay_ms: 5, chunk_size: 1 } } },
      ],
    },
    async ({ out, post, get, captures }) => {
      const session = (await (await get('/_bench/health')).json()).session;
      const start = Date.now();
      const slow = await post('/v1/chat/completions', { ...chat('slow'), stream: true });
      const next = await post('/_bench/session', { name: 'fast', script: [header, rule({}, 'fast')] });
      assert.equal(next.status, 200);
      await post('/completion', { prompt: 'fast' });
      await slow.text();
      assert.ok(Date.now() - start >= 100);
      const restarted = await createBench({ mode: 'echo', out });
      try {
        const url = await listen(restarted);
        await (await fetch(url + '/v1/models')).text();
        const sorted = captures().sort((a, b) => a.seq - b.seq);
        assert.deepEqual(
          sorted.map((r) => r.seq),
          [1, 2, 3],
        );
        assert.equal(sorted[0].session, session);
        assert.equal(sorted[1].session, 'fast');
        assert.equal(sorted[1].call, 1);
      } finally {
        await close(restarted);
      }
    },
  ));

test('Hugging Face tokenizer counts locally, without adding special tokens or contacting the Hub', () =>
  bench({ mode: 'echo' }, async ({ dir }) => {
    writeFileSync(
      join(dir, 'tokenizer.json'),
      JSON.stringify({
        model: { type: 'WordLevel', vocab: { '[UNK]': 0, hello: 1 }, unk_token: '[UNK]' },
        pre_tokenizer: { type: 'WhitespaceSplit' },
        added_tokens: [],
        decoder: null,
        normalizer: null,
        post_processor: null,
      }),
    );
    writeFileSync(join(dir, 'tokenizer_config.json'), '{}');
    await bench({ mode: 'echo', tokenizer: dir }, async ({ post, captures }) => {
      const response = await post('/completion', { prompt: 'hello hello' });
      assert.equal((await response.json()).tokens_evaluated, 2);
      assert.deepEqual(captures()[0].size, {
        characters: 11,
        estimated_tokens: 3,
        tokenizer: dir,
        tokens: 2,
      });
    });
  }));
