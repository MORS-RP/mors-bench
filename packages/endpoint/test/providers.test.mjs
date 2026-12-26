import test from 'node:test';
import assert from 'node:assert/strict';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { bench, events, script } from './helpers.mjs';

const model = 'bench-main';
const messages = [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }];
const params = { model, max_tokens: 10, temperature: 0.1, top_p: 0.8 };
const openai = (base) => new OpenAI({ baseURL: base + '/v1', apiKey: 'fake-openai-key', maxRetries: 0 });
const anthropic = (base) => new Anthropic({ baseURL: base, apiKey: 'fake-claude-key', maxRetries: 0 });

test('OpenAI models, chat, reasoning, stream usage and final sentinel', () =>
  bench({ script }, async ({ base, post, captures }) => {
    const client = openai(base);
    const models = await client.models.list();
    assert.deepEqual(
      models.data.map((m) => m.id),
      [model, 'bench-aux'],
    );
    const chat = { ...params, messages };
    const full = await client.chat.completions.create(chat);
    assert.equal(full.object, 'chat.completion');
    assert.equal(full.choices[0].finish_reason, 'length');
    assert.deepEqual(full.choices[0].message, {
      role: 'assistant',
      content: 'Hi 👋!',
      reasoning_content: 'OK',
    });
    assert.deepEqual(full.usage, { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 });
    const chunks = [];
    for await (const chunk of await client.chat.completions.create({
      ...chat,
      stream: true,
      stream_options: { include_usage: true },
    })) {
      chunks.push(chunk);
    }
    assert.equal(chunks[0].choices[0].delta.role, 'assistant');
    assert.equal(chunks.at(-2).choices[0].finish_reason, 'length');
    assert.deepEqual(chunks.at(-1).usage, full.usage);
    assert.deepEqual(chunks.at(-1).choices, []);
    const deltas = chunks.flatMap((chunk) => chunk.choices.map((c) => c.delta));
    assert.deepEqual(deltas.map((d) => d.content).filter(Boolean), [...'Hi 👋!']);
    assert.equal(deltas.map((d) => d.reasoning_content).join(''), 'OK');
    const frames = await events(await post('/v1/chat/completions', { ...chat, stream: true }));
    assert.equal(frames.at(-1).data, '[DONE]');
    assert.ok(frames.every((f) => !f.data.usage));
    const rows = captures();
    assert.deepEqual(
      rows.map((row) => row.call),
      [undefined, 1, 2, 3],
    );
    assert.deepEqual(rows[1].request.normalized, { messages, params, stream: false });
    assert.deepEqual(rows[1].size, { characters: 5, estimated_tokens: 2 });
    assert.ok(!JSON.stringify(rows).includes('fake-openai-key'));
  }));

test('OpenAI legacy completions parse as text, streamed and non-streamed', () =>
  bench({ script }, async ({ base, captures }) => {
    const client = openai(base);
    const input = { ...params, prompt: 'Hello' };
    const full = await client.completions.create(input);
    assert.equal(full.choices[0].text, 'Hi 👋!');
    const chunks = [];
    for await (const chunk of await client.completions.create({ ...input, stream: true })) chunks.push(chunk);
    assert.equal(chunks.map((c) => c.choices[0].text).join(''), full.choices[0].text);
    assert.equal(chunks.at(-1).choices[0].finish_reason, 'length');
    assert.ok(chunks.every((c) => c.object === 'text_completion'));
    assert.deepEqual(
      captures().map((c) => c.request.normalized),
      [false, true].map((stream) => ({
        prompt: input.prompt,
        params,
        stream,
      })),
    );
  }));

test('Anthropic SDK assembles thinking, signature, text, stop and usage. Chat normalization agrees', () =>
  bench({ script }, async ({ base, post, captures }) => {
    const client = anthropic(base);
    const system = [{ type: 'text', text: 'Rules' }];
    const input = { ...params, system, messages, stop_sequences: ['END'] };
    const full = await client.messages.create(input);
    assert.equal(full.stop_reason, 'max_tokens');
    assert.deepEqual(full.usage, { input_tokens: 7, output_tokens: 3 });
    assert.equal(full.content[0].thinking, 'OK');
    assert.equal(full.content[1].text, 'Hi 👋!');
    const stream = client.messages.stream(input);
    const final = await stream.finalMessage();
    assert.deepEqual(final.content, full.content);
    assert.equal(final.usage.output_tokens, 3);
    assert.equal(final.usage.input_tokens, 7);
    assert.equal(final.stop_reason, 'max_tokens');
    const frames = await events(await post('/v1/messages', { ...input, stream: true }));
    assert.deepEqual(
      frames.map((f) => f.event),
      [
        'message_start',
        'ping',
        'content_block_start',
        ...Array(3).fill('content_block_delta'),
        'content_block_stop',
        'content_block_start',
        ...Array(5).fill('content_block_delta'),
        'content_block_stop',
        'message_delta',
        'message_stop',
      ],
    );
    assert.ok(frames.every((f) => f.event === f.data.type));
    await openai(base).chat.completions.create({
      ...params,
      messages: [{ role: 'system', content: system }, ...messages],
      stop: ['END'],
    });
    const rows = captures();
    assert.match(rows[0].request.headers['anthropic-version'], /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    assert.ok(!JSON.stringify(rows).includes('fake-claude-key'));
    assert.deepEqual(rows[0].request.normalized, rows.at(-1).request.normalized);
  }));

test('llama.cpp and KoboldCpp preserve options, use native SSE framing and normalize text parameters', () =>
  bench({ script }, async ({ post, get, captures }) => {
    const common = { prompt: 'Greetings', temperature: 0, seed: 33 };
    const extra = { grammar: 'root ::= "x"', json_schema: { type: 'string' }, cache_prompt: true };
    const llama = { ...common, n_predict: 12, stop: ['!'] };
    const kobold = { ...common, max_length: 12, stop_sequence: ['!'] };
    assert.deepEqual(await (await get('/api/v1/model')).json(), { result: model });
    assert.deepEqual(await (await post('/api/extra/tokencount', common)).json(), { value: 3 });
    const full = await (await post('/completion', { ...llama, ...extra })).json();
    assert.equal(full.content, 'Hi 👋!');
    assert.equal(full.stop_type, 'limit');
    assert.equal(full.tokens_predicted, 3);
    const frames = await events(await post('/completion', { ...llama, stream: true }));
    assert.equal(frames.map((f) => f.data.content).join(''), full.content);
    assert.equal(frames.at(-1).data.stop, true);
    assert.ok(frames.slice(0, -1).every((f) => f.data.stop === false && !f.event));
    const reply = await (await post('/api/v1/generate', kobold)).json();
    assert.deepEqual(reply.results, [{ text: full.content }]);
    const native = await events(await post('/api/extra/generate/stream', kobold));
    assert.ok(native.every((f) => f.event === 'message'));
    assert.equal(native.map((f) => f.data.token).join(''), full.content);
    const rows = captures();
    assert.deepEqual(rows[2].request.normalized.params, {
      temperature: 0,
      seed: 33,
      max_tokens: 12,
      stop: ['!'],
      ...extra,
    });
    assert.deepEqual(rows[3].request.normalized, rows[5].request.normalized);
    assert.deepEqual(
      rows.map((row) => row.call),
      [undefined, undefined, 1, 2, 3, 4],
    );
  }));
