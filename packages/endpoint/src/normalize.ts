export type Data = Record<string, unknown>;
export type Message = { role: string; content: unknown };
export type Normalized = {
  messages?: Message[];
  prompt?: unknown;
  params: Data;
  stream: boolean;
};

export function object(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const endpoints = [
  ['POST /v1/chat/completions', 'openai.chat'],
  ['POST /v1/completions', 'openai.completions'],
  ['POST /v1/messages', 'anthropic.messages'],
  ['POST /completion', 'llamacpp.completion'],
  ['POST /api/v1/generate', 'kobold.generate'],
  ['POST /api/extra/generate/stream', 'kobold.generate'],
  ['GET /v1/models', 'openai.models'],
  ['GET /api/v1/model', 'kobold.model'],
  ['GET /api/v1/info/version', 'kobold.version'],
  ['GET /api/extra/version', 'kobold.extra.version'],
  ['POST /api/extra/tokencount', 'kobold.tokencount'],
] as const;

export type Api = (typeof endpoints)[number][1] | 'unknown';
const routes = new Map<string, Api>(endpoints);

export function resolveRoute(path: string, method: string, lanes: Map<string, string>) {
  const [, prefix, ...rest] = path.split('/');
  const lane =
    prefix && !routes.has(method + ' ' + path) && ['main', 'aux', ...lanes.values()].includes(prefix)
      ? prefix
      : undefined;
  const route = lane ? '/' + rest.join('/') : path;
  const api: Api = routes.get(method + ' ' + route) ?? 'unknown';
  return { api, route, lane };
}

export function normalize(data: Data, api: Api, route: string): Normalized {
  const { messages, system, prompt, stream, ...params } = data;
  for (const [alias, key] of Object.entries({
    max_completion_tokens: 'max_tokens',
    n_predict: 'max_tokens',
    max_length: 'max_tokens',
    stop_sequence: 'stop',
    stop_sequences: 'stop',
    sampler_seed: 'seed',
  })) {
    if (alias in params && !(key in params)) {
      params[key] = params[alias];
      delete params[alias];
    }
  }
  const normalized: Normalized = {
    params,
    stream: api === 'kobold.generate' ? route.endsWith('/stream') : stream === true,
  };
  if (api === 'openai.chat' || api === 'anthropic.messages') {
    if (!Array.isArray(messages)) throw new Error('Expected messages');
    normalized.messages = messages.map((message) => {
      if (!object(message) || typeof message.role !== 'string') throw new Error('Invalid message');
      return { role: message.role, content: message.content ?? null };
    });
    if (system !== undefined) normalized.messages.unshift({ role: 'system', content: system });
  } else if (prompt !== undefined) {
    normalized.prompt = prompt;
  } else if (api === 'openai.completions' || api === 'llamacpp.completion' || api === 'kobold.generate') {
    throw new Error('Expected prompt');
  }
  return normalized;
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(text).join('\n');
  if (object(value)) return text(value.text ?? value.content ?? value.thinking);
  return typeof value === 'number' ? String(value) : '';
}

export function promptText(input: Normalized): string {
  return input.messages?.map((m) => text(m.content)).join('\n') ?? text(input.prompt);
}

export function matchText(input: Normalized): string {
  return input.messages
    ? text(input.messages.findLast((m) => m.role === 'user')?.content)
    : text(input.prompt);
}

export function characters(value: string) {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

export const estimate = (value: string) => Math.ceil(characters(value) / 4);
