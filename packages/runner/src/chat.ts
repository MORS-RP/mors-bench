import { endpoint, type Model, type Message } from './suite.js';

export interface Reply {
  status: 'ok';
  assistant: string;
  reported_model: string | null;
  finish_reason: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
}

export interface Failure {
  status: 'error';
  error: 'http' | 'invalid_response' | 'transport' | 'timeout' | 'interrupted';
  http_status?: number;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function count(n: unknown) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function decode(data: unknown, ollama: boolean): Reply | Failure {
  const invalid = { status: 'error', error: 'invalid_response' } as const;
  if (!object(data) || data.error) return invalid;
  const choice = ollama ? data : Array.isArray(data.choices) && data.choices[0];
  if (!object(choice) || !object(choice.message) || (ollama && data.done !== true)) return invalid;
  const { role, content } = choice.message;
  if (role !== 'assistant' || typeof content !== 'string' || !content.trim()) return invalid;
  const finish = ollama ? data.done_reason : choice.finish_reason;
  const usage = object(data.usage) ? data.usage : {};
  return {
    status: 'ok',
    assistant: content,
    reported_model: typeof data.model === 'string' ? data.model : null,
    finish_reason: typeof finish === 'string' ? finish : null,
    prompt_tokens: count(ollama ? data.prompt_eval_count : usage.prompt_tokens),
    completion_tokens: count(ollama ? data.eval_count : usage.completion_tokens),
  };
}

export async function chat(
  model: Model,
  messages: Message[],
  seed: number,
  timeout: number,
  signal?: AbortSignal,
): Promise<Reply | Failure> {
  const ollama = model.api === 'ollama.chat';
  const common = { model: model.model, messages, stream: false };
  const options = { ...model.params, seed };
  const body = ollama
    ? {
        ...common,
        think: model.think,
        options: { ...options, num_predict: model.max_tokens, num_ctx: model.context_tokens },
      }
    : { ...common, ...options, max_tokens: model.max_tokens };

  const deadline = AbortSignal.timeout(timeout);
  try {
    const res = await fetch(endpoint(model), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { status: 'error', error: 'http', http_status: res.status };
    }
    const raw = await res.text();
    try {
      return decode(JSON.parse(raw), ollama);
    } catch {
      return { status: 'error', error: 'invalid_response' };
    }
  } catch {
    // Error bodies and transport exceptions can echo prompts and credentials.
    return {
      status: 'error',
      error: signal?.aborted ? 'interrupted' : deadline.aborted ? 'timeout' : 'transport',
    };
  }
}
