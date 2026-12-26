import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { estimate, object, type Api, type Data } from './normalize.js';
import type { Reply } from './script.js';

export function discovery(api: Api, models: string[]) {
  switch (api) {
    case 'openai.models':
      return {
        object: 'list',
        data: models.map((id) => ({ id, object: 'model', created: 0, owned_by: 'mors-bench' })),
      };
    case 'kobold.model':
      return { result: models[0] };
    case 'kobold.version':
      return { result: '1.2.5' };
    case 'kobold.extra.version':
      return { result: 'KoboldCpp', version: '1.70' };
  }
}

export function prepare(api: Api, reply: Reply, inputCount: number) {
  const { text, finish = 'stop', usage = {} } = reply;
  const reasoning = api === 'openai.chat' || api === 'anthropic.messages' ? reply.reasoning : undefined;
  const { input_tokens, output_tokens, prompt_tokens, completion_tokens, total_tokens, ...extra } = usage;
  const input = input_tokens ?? prompt_tokens ?? inputCount;
  const output = output_tokens ?? completion_tokens ?? estimate((reasoning ?? '') + text);
  const counts: Record<string, number> =
    api === 'anthropic.messages'
      ? { input_tokens: input, output_tokens: output, ...extra }
      : {
          prompt_tokens: input,
          completion_tokens: output,
          total_tokens: total_tokens ?? input + output,
          ...extra,
        };
  return { text, finish, reasoning, usage: counts };
}

type Answer = ReturnType<typeof prepare>;
type Sent = { text: string; reasoning: string };
type Frame = { data: Data | '[DONE]'; event?: string; delta?: { field: keyof Sent; part: string } };

function* chunks(text: string, size: number) {
  let part = '',
    count = 0;
  for (const point of text) {
    part += point;
    if (++count === size) {
      yield part;
      part = '';
      count = 0;
    }
  }
  if (part) yield part;
}

function openai(chat: boolean, model: string, answer: Answer, size: number, includeUsage: boolean) {
  const { text, reasoning, usage, finish } = answer;
  const common = {
    id: (chat ? 'chatcmpl-' : 'cmpl-') + randomUUID(),
    created: Math.floor(Date.now() / 1000),
    model,
  };
  const message = { role: 'assistant', content: text, reasoning_content: reasoning };
  const choice = { index: 0, logprobs: null, finish_reason: finish, ...(chat ? { message } : { text }) };
  const body = { ...common, object: chat ? 'chat.completion' : 'text_completion', choices: [choice], usage };

  function* stream(): Generator<Frame> {
    const base = { ...common, object: chat ? 'chat.completion.chunk' : 'text_completion' };
    const delta = (value: string | Data, end = false) => ({
      ...base,
      choices: [
        {
          index: 0,
          ...(chat ? { delta: value } : { text: value }),
          logprobs: null,
          finish_reason: end ? finish : null,
        },
      ],
      ...(includeUsage ? { usage: null } : {}),
    });
    if (chat) {
      yield { data: delta({ role: 'assistant', content: '' }) };
      for (const part of chunks(reasoning ?? '', size)) {
        yield { data: delta({ reasoning_content: part }), delta: { field: 'reasoning', part } };
      }
    }
    for (const part of chunks(text, size)) {
      yield { data: delta(chat ? { content: part } : part), delta: { field: 'text', part } };
    }
    yield { data: delta(chat ? {} : '', true) };
    if (includeUsage) yield { data: { ...base, choices: [], usage } };
    yield { data: '[DONE]' };
  }
  return { body, stream };
}

function anthropic(model: string, answer: Answer, size: number) {
  const { text, reasoning, finish, usage } = answer;
  const content = [
    ...(reasoning !== undefined
      ? [{ type: 'thinking' as const, thinking: reasoning, signature: 'bench' }]
      : []),
    { type: 'text' as const, text },
  ];
  const stop = { stop_reason: finish === 'length' ? 'max_tokens' : 'end_turn', stop_sequence: null };
  const body = {
    id: 'msg_' + randomUUID(),
    type: 'message',
    role: 'assistant',
    model,
    content,
    ...stop,
    usage,
  };
  const event = (type: string, fields: Data = {}): Frame => ({
    event: type,
    data: { type, ...fields },
  });
  function* stream(): Generator<Frame> {
    yield event('message_start', {
      message: {
        ...body,
        content: [],
        stop_reason: null,
        usage: { ...usage, output_tokens: 0 },
      },
    });
    yield event('ping');
    for (const [index, block] of content.entries()) {
      const thinking = block.type === 'thinking';
      yield event('content_block_start', {
        index,
        content_block: thinking
          ? { type: 'thinking', thinking: '', signature: '' }
          : { type: 'text', text: '' },
      });
      for (const part of chunks(thinking ? block.thinking : block.text, size)) {
        const delta = thinking
          ? { type: 'thinking_delta', thinking: part }
          : { type: 'text_delta', text: part };
        yield {
          ...event('content_block_delta', { index, delta }),
          delta: { field: thinking ? 'reasoning' : 'text', part },
        };
      }
      if (thinking) {
        yield event('content_block_delta', {
          index,
          delta: { type: 'signature_delta', signature: block.signature },
        });
      }
      yield event('content_block_stop', { index });
    }
    yield event('message_delta', { delta: stop, usage: { output_tokens: usage.output_tokens } });
    yield event('message_stop');
  }
  return { body, stream };
}

function completion(kobold: boolean, model: string, answer: Answer, size: number) {
  const { text, finish, usage } = answer;
  const length = finish === 'length';
  const end = {
    index: 0,
    model,
    content: text,
    stop: true,
    stop_type: length ? 'limit' : 'eos',
    stopped_limit: length,
    stopped_eos: !length,
    stopped_word: false,
    stopping_word: '',
    tokens_evaluated: usage.prompt_tokens,
    tokens_predicted: usage.completion_tokens,
    truncated: false,
    tokens: [],
  };
  const body = kobold ? { results: [{ text }] } : end;
  function* stream(): Generator<Frame> {
    for (const part of chunks(text, size)) {
      const delta = { field: 'text' as const, part };
      yield kobold
        ? { event: 'message', data: { token: part }, delta }
        : { data: { index: 0, content: part, stop: false, tokens: [] }, delta };
    }
    if (!kobold) yield { data: { ...end, content: '' } };
  }
  return { body, stream };
}

export function wire(api: Api, params: Data, answer: Answer, size = 8) {
  const model = typeof params.model === 'string' ? params.model : 'bench-main';
  switch (api) {
    case 'openai.chat':
    case 'openai.completions':
      return openai(
        api === 'openai.chat',
        model,
        answer,
        size,
        object(params.stream_options) && params.stream_options.include_usage === true,
      );
    case 'anthropic.messages':
      return anthropic(model, answer, size);
    default:
      return completion(api === 'kobold.generate', model, answer, size);
  }
}

export async function write(res: ServerResponse, chunk: string | Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!res.write(chunk)) await once(res, 'drain', { signal });
}

export async function sendStream(
  res: ServerResponse,
  frames: Iterable<Frame>,
  options: Reply['stream'],
  signal: AbortSignal,
  sent: Sent,
) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders();
  let first = true;
  for (const { event, data, delta } of frames) {
    if (delta) {
      const delay = first ? options?.ttft_ms : options?.delay_ms;
      if (delay) await sleep(delay, undefined, { signal });
      first = false;
    }
    const label = event ? 'event: ' + event + '\n' : '';
    await write(res, label + 'data: ' + (data === '[DONE]' ? data : JSON.stringify(data)) + '\n\n', signal);
    if (delta) sent[delta.field] += delta.part;
  }
}
