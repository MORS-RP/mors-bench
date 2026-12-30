import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import type { Binding, Input } from '@mors-rp/engine';

export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface Model {
  id: string;
  api: 'openai.chat' | 'ollama.chat';
  base_url: string;
  model: string;
  max_tokens: number;
  context_tokens?: number;
  think?: boolean;
  params?: {
    temperature?: number;
    top_p?: number;
    top_k?: number;
    min_p?: number;
    repeat_penalty?: number;
    stop?: string[];
  };
}

export interface MorsConfig {
  preset: string;
  card?: string;
  greeting?: number | false;
  persona?: NonNullable<Input['persona']>;
  selections?: NonNullable<Input['selections']>;
  lorebooks?: (Omit<Binding, 'json'> & { path: string })[];
  trace?: 'redacted' | 'full';
  include_card_book?: boolean;
}

export interface Scenario {
  id: string;
  mors?: MorsConfig;
  initial_messages?: Message[];
  turns: string[];
}

export interface Suite {
  format: 'mors.bench.suite';
  version: '0.1';
  id: string;
  timeout_ms?: number;
  models: Model[];
  scenarios: Scenario[];
  seeds: number[];
}

export class RunnerError extends Error {}

export function schema(name: string) {
  return JSON.parse(readFileSync(new URL('../schemas/' + name + '.schema.json', import.meta.url), 'utf8'));
}

const check = new Ajv().compile<Suite>(schema('suite'));

export function endpoint(model: Model) {
  const local = model.api === 'ollama.chat';
  let url: URL;
  try {
    url = new URL(model.base_url);
  } catch {
    throw new RunnerError('Invalid base_url for ' + model.id);
  }
  const prefix = local ? '/api' : '/v1';
  const path = url.pathname.replace(/\/$/, '');
  if (path && path !== prefix) throw new RunnerError('Wrong API path for ' + model.id);
  return url.origin + prefix + (local ? '/chat' : '/chat/completions');
}

export function parseSuite(data: unknown): Suite {
  if (!check(data)) {
    const err = check.errors![0]!;
    throw new RunnerError('Invalid suite at ' + (err.instancePath || '/') + ': ' + err.message);
  }
  for (const group of ['models', 'scenarios'] as const) {
    const ids = data[group].map((item) => item.id);
    if (new Set(ids).size !== ids.length) throw new RunnerError('Duplicate id in ' + group);
  }
  for (const model of data.models) {
    endpoint(model);
    if (model.api !== 'ollama.chat' && model.think !== undefined)
      throw new RunnerError('think is only supported for ollama.chat');
    if (model.context_tokens !== undefined && model.max_tokens >= model.context_tokens)
      throw new RunnerError('max_tokens must be below context_tokens for ' + model.id);
  }
  for (const { mors } of data.scenarios) {
    if (!mors) continue;
    if (!mors.card && (typeof mors.greeting === 'number' || mors.include_card_book))
      throw new RunnerError('A greeting or embedded lore requires a character card');
    const ids = (mors.lorebooks ?? []).map((b) => b.binding);
    if (new Set(ids).size !== ids.length) throw new RunnerError('Duplicate MORS lore binding');
  }
  return data;
}

export function plan(suite: Suite) {
  const repeats = suite.models.length * suite.seeds.length;
  return {
    conversations: repeats * suite.scenarios.length,
    turns: repeats * suite.scenarios.reduce((n, s) => n + s.turns.length, 0),
  };
}
