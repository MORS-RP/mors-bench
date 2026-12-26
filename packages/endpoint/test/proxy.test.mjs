import test from 'node:test';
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
      assert.equal((await claude.json()).error, 'reflected ' + secret);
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
