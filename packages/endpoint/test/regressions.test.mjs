import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { bench, header, validate, script } from './helpers.mjs';

test('token counts and dummy API keys leave formatting, prompt, and model unchanged', () =>
  bench({ mode: 'echo', echo: 'test' }, async ({ post, captures }) => {
    const raw =
      ' { "model" : "test", "messages":[{"role":"user","content":"This is a test."}],\n' +
      ' "max_tokens":512, "temperature":1.00, "seed":9007199254740993 }\n';
    await post('/v1/chat/completions', raw, {
      authorization: 'Bearer test',
      'x-max-tokens': '512',
      'x-token-budget': '1',
      'x-api-key': 'bench',
    });
    const [row] = captures();
    assert.equal(row.request.raw, raw);
    assert.equal(JSON.parse(row.request.raw).max_tokens, 512);
    assert.equal(row.request.normalized.params.model, 'test');
    assert.equal(row.request.normalized.messages[0].content, 'This is a test.');
    assert.equal(row.response.text, 'test');
    assert.ok(!JSON.stringify(row.request.headers).includes('token'));
  }));

test('escaped credential names, duplicate properties, containers and reflected values are removed in both views', () =>
  bench({ mode: 'echo' }, async ({ post, get, captures, out }) => {
    const raw =
      '{ "prompt":"safe", "api_\\u006bey":"secret-one", "api_key" : "secret-two",' +
      ' "metadata": [{"X-Api-\\u004bey": {"nested":["secret-three"]}},{"authorization":12345}],' +
      ' "comment":"client-\\u0073ecret-four", "unchanged":1.00 }';
    await post('/completion', raw, { authorization: 'Bearer client-secret-four' });
    await post('/missing', '{"nested":[{"accessToken":"secret-five"}]}');
    await post('/completion', '{"api_key":"secret-six');
    const [row, unknown, broken] = captures();
    assert.equal(unknown.response.http_status, 404);
    assert.equal(broken.response.http_status, 400);
    const parsed = JSON.parse(row.request.raw);
    assert.equal(parsed.prompt, 'safe');
    assert.equal(parsed.api_key, '[REDACTED]');
    assert.equal(parsed.metadata[0]['X-Api-Key'], '[REDACTED]');
    assert.equal(parsed.metadata[1].authorization, '[REDACTED]');
    assert.equal(parsed.comment, '[REDACTED]');
    assert.match(row.request.raw, /"unchanged":1\.00/);
    assert.equal(row.request.normalized.params.api_key, '[REDACTED]');
    assert.equal(row.request.normalized.params.metadata[1].authorization, '[REDACTED]');
    const disk = readFileSync(out, 'utf8');
    assert.doesNotMatch(disk, /secret-|client-|Bearer /);
    assert.equal(await (await get('/_bench/captures')).text(), disk);
  }));

test('blocked browser calls are recorded without running scripts or allowing control actions', () =>
  bench(
    { script: [header, { match: { call: 1 }, reply: { text: 'first' } }] },
    async ({ post, get, captures }) => {
      const origin = { origin: 'http://localhost:8000' };
      const health = async () => (await (await get('/_bench/health')).json()).session;
      const before = await health();
      assert.equal((await post('/_bench/session', { name: 'forbidden' }, origin)).status, 403);
      assert.equal((await post('/_bench/reset', {}, origin)).status, 403);
      assert.equal(await health(), before);
      const blocked = await post(
        '/aux/v1/completions',
        { prompt: 'blocked', api_key: 'hidden-value' },
        origin,
      );
      assert.equal(blocked.status, 403);
      assert.equal((await post('/unknown', { prompt: 'missing' }, origin)).status, 404);
      const ok = await post('/aux/v1/completions', { prompt: 'allowed' });
      assert.equal((await ok.json()).choices[0].text, 'first');
      const rows = captures();
      assert.deepEqual(
        rows.map((row) => [row.status, row.response.http_status, row.call]),
        [
          ['error', 403, undefined],
          ['error', 403, undefined],
          ['error', 403, undefined],
          ['error', 404, undefined],
          ['scripted', 200, 1],
        ],
      );
      assert.equal(rows[0].request.raw, '');
      assert.equal(rows[1].request.raw, '');
      assert.equal(rows[2].lane, 'aux');
      assert.equal(JSON.parse(rows[2].request.raw).prompt, 'blocked');
      assert.doesNotMatch(JSON.stringify(rows), /hidden-value|forbidden/);
    },
  ));

test('capture schema distinguishes generations, probes, failures and upstream responses', () =>
  bench({ script }, async ({ post, get, captures }) => {
    const check = validate('capture');
    await post('/completion', { prompt: 'hello' });
    await post('/v1/messages', { messages: [] });
    await get('/v1/models');
    await post('/completion', '{');
    const [text, chat, models, bad] = captures();
    const without = (source, path) => {
      const row = structuredClone(source);
      const parts = path.split('.');
      const key = parts.pop();
      delete parts.reduce((value, name) => value[name], row)[key];
      assert.throws(() => check(row), undefined, path);
    };
    for (const field of [
      'request.normalized.prompt',
      'call',
      'response.text',
      'response.finish',
      'response.usage',
      'response.rule',
    ])
      without(text, field);
    without(chat, 'request.normalized.messages');
    without(models, 'response.body');
    without(bad, 'response.error');
    assert.throws(() => check({ ...chat, status: 'proxied' }));
    assert.throws(() => check({ ...text, status: 'unscripted' }));
    const both = structuredClone(chat);
    both.request.normalized.prompt = 'ambiguous';
    assert.throws(() => check(both));
  }));

for (const [path, reasoning] of [
  ['/v1/completions', false],
  ['/v1/messages', true],
]) {
  test('disconnect records only written deltas and separates planned output for ' + path, () =>
    bench(
      {
        script: [
          header,
          {
            match: {},
            reply: {
              text: 'ABC',
              ...(reasoning ? { reasoning: 'XYZ' } : {}),
              stream: { chunk_size: 1, delay_ms: 1000 },
            },
          },
        ],
      },
      async ({ post, captures }) => {
        const response = await post(path, {
          ...(reasoning ? { messages: [] } : { prompt: 'start' }),
          stream: true,
        });
        const reader = response.body.getReader();
        let received = '';
        const first = reasoning ? '"thinking":"X"' : '"text":"A"';
        while (!received.includes(first)) {
          const { done, value } = await reader.read();
          assert.equal(done, false);
          received += new TextDecoder().decode(value);
        }
        await reader.cancel();
        for (let i = 0; i < 100 && !captures().length; i++) await sleep(20);
        const [row] = captures();
        assert.equal(row?.status, 'error');
        assert.equal(row.response.text, reasoning ? '' : 'A');
        assert.equal(row.response.reasoning, reasoning ? 'X' : undefined);
        assert.equal(row.response.planned.text, 'ABC');
        assert.equal(row.response.planned.reasoning, reasoning ? 'XYZ' : undefined);
        assert.equal(row.response.planned.finish, 'stop');
        assert.equal(row.response.finish, undefined);
        assert.equal(row.response.usage, undefined);
        assert.equal(row.response.error, 'Client disconnected');
      },
    ),
  );
}
