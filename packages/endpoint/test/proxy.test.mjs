import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { bench, close, listen } from './helpers.mjs';
import { createBench } from '../dist/server.js';

test('proxy forwards exact HTTP bodies, streams, status and only provider-specific upstream credentials', async () => {
  const calls = [];
  const secret = 'upstream-fixture-credential';
  const env = 'MORS_TEST_FIXTURE_UPSTREAM';
  const events = 'data: {"text":"🔥"}\n\ndata: [DONE]\n\n';
  const upstream = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ path: req.url, headers: req.headers, raw });
    if (req.url.endsWith('/messages')) {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'reflected ' + req.headers['x-api-key'] }));
    } else if (req.url.endsWith('/models')) {
      res.writeHead(307, { location: '/must-not-follow' });
      res.end();
    } else {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const bytes = Buffer.from(events);
      const split = bytes.indexOf('🔥') + 1;
      res.write(bytes.subarray(0, split));
      setTimeout(() => res.end(bytes.subarray(split)), 15);
    }
  });
  const base = await listen(upstream);
  const options = { mode: 'proxy', upstream: base + '/provider/v1/', upstreamKeyEnv: env };
  const old = process.env[env];
  process.env[env] = secret;
  try {
    await bench(options, async ({ post, get, captures, out }) => {
      const headers = {
        'x-api-key': 'local-anthropic-key',
        authorization: 'Bearer local-bearer-key',
        'anthropic-version': '2023-06-01',
        cookie: 'local-cookie',
      };
      const raw = ' { "messages": [], "stream": true }\n';
      const chat = await post('/aux/v1/chat/completions?key=local-query-key', raw, headers);
      assert.equal(await chat.text(), events);
      assert.equal(calls[0].raw, raw);
      assert.equal(calls[0].path, '/provider/v1/chat/completions');
      assert.equal(calls[0].headers.authorization, 'Bearer ' + secret);
      assert.equal(calls[0].headers['x-api-key'], undefined);
      assert.equal(calls[0].headers.cookie, undefined);
      const claude = await post('/v1/messages', { messages: [] }, headers);
      assert.equal(claude.status, 429);
      assert.equal((await claude.json()).error, 'reflected [REDACTED]');
      assert.equal(calls[1].headers.authorization, undefined);
      assert.equal(calls[1].headers['x-api-key'], secret);
      assert.equal(calls[1].headers['anthropic-version'], '2023-06-01');
      assert.equal((await get('/v1/models')).status, 307);
      assert.equal((await post('/completion', { prompt: 'unsupported' })).status, 400);
      assert.equal((await post('/other', {})).status, 404);
      assert.equal(calls.length, 3);
      const rows = captures();
      assert.equal(rows[0].lane, 'aux');
      assert.equal(rows[0].response.raw, events);
      assert.equal(rows[0].request.raw, raw);
      assert.equal(rows[1].status, 'proxied');
      assert.equal(rows[1].response.http_status, 429);
      assert.match(rows[1].response.raw, /REDACTED/);
      const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
      const summary = execFileSync(process.execPath, [cli, 'inspect', out], { encoding: 'utf8' });
      assert.match(summary, /5 records, 3 errors \(1 upstream HTTP error\)/);
      assert.doesNotMatch(readFileSync(out, 'utf8'), /upstream-fixture|local-|Bearer/);
    });
  } finally {
    await close(upstream);
    if (old === undefined) delete process.env[env];
    else process.env[env] = old;
  }
});

test('missing upstream secret and URL credentials fail before listening', async () => {
  const opts = { mode: 'proxy', upstream: 'http://127.0.0.1', upstreamKeyEnv: 'MORS_TEST_MISSING_KEY' };
  await assert.rejects(createBench(opts), /Missing upstream key/);
  await assert.rejects(
    createBench({ ...opts, upstream: 'https://user:password@example.invalid' }),
    /without credentials/,
  );
});

test('proxy masks reflected keys across transport chunks without buffering a whole SSE response', async () => {
  const env = 'MORS_TEST_FIXTURE_SSE';
  const secret = 'fixture-key-split';
  const old = process.env[env];
  process.env[env] = secret;
  let finish;
  const gate = new Promise((resolve) => {
    finish = resolve;
  });
  const provider = createServer(async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    res.write('event: message\r\ndata: {"text":"fixture-');
    setTimeout(() => res.write('key-split","hint":"fixture-\\u006bey-split"}\r\n\r\n'), 15);
    await gate;
    res.end('data: [DONE]\n\n');
  });
  const base = await listen(provider);
  try {
    await bench({ mode: 'proxy', upstream: base, upstreamKeyEnv: env }, async ({ base, captures }) => {
      const response = await fetch(base + '/v1/completions', {
        method: 'POST',
        body: '{"prompt":"test","stream":true}',
        signal: AbortSignal.timeout(3500),
      });
      const reader = response.body.getReader();
      let result = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        result += new TextDecoder().decode(value);
        if (result.includes('\r\n\r\n')) finish();
      }
      assert.equal(
        result,
        'event: message\r\ndata: {"text":"[REDACTED]","hint":"[REDACTED]"}\r\n\r\ndata: [DONE]\n\n',
      );
      assert.equal(captures()[0].response.raw, result);
    });
  } finally {
    finish();
    await close(provider);
    if (old === undefined) delete process.env[env];
    else process.env[env] = old;
  }
});

test('inspect separates upstream HTTP failures from transport failures without double counting', async () => {
  const env = 'MORS_TEST_FIXTURE_INSPECT';
  const old = process.env[env];
  process.env[env] = 'test-inspect-fixture';
  const provider = createServer((req, res) => {
    if (req.url === '/v1/messages') return res.destroy();
    res.writeHead(req.url === '/v1/models' ? 503 : 429, { 'content-type': 'application/json' });
    res.end('{"error":"retry later"}');
  });
  const base = await listen(provider);
  try {
    await bench(
      { mode: 'proxy', upstream: base, upstreamKeyEnv: env },
      async ({ post, get, captures, out }) => {
        const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
        const inspect = () => execFileSync(process.execPath, [cli, 'inspect', out], { encoding: 'utf8' });
        await (await post('/v1/completions', { prompt: 'one' })).text();
        assert.match(inspect(), /1 record, 1 error \(1 upstream HTTP error\)/);
        await (await get('/v1/models')).text();
        await (await post('/v1/messages', { messages: [] })).text();
        assert.deepEqual(
          captures().map((c) => [c.status, c.response.http_status]),
          [
            ['proxied', 429],
            ['proxied', 503],
            ['error', 502],
          ],
        );
        assert.match(inspect(), /3 records, 3 errors \(2 upstream HTTP errors\)/);
      },
    );
  } finally {
    await close(provider);
    if (old === undefined) delete process.env[env];
    else process.env[env] = old;
  }
});
