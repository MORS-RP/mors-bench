import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  characters,
  matchText,
  normalize,
  object,
  promptText,
  resolveRoute,
  type Data,
} from './normalize.js';
import { upstream } from './proxy.js';
import { Session, type Script } from './script.js';
import { allowedHeaders, openStore, records, type Capture } from './store.js';
import { secrets } from './privacy.js';
import { loadTokenizer } from './tokenizer.js';
import { discovery, prepare, sendStream, wire, write } from './wire.js';

export type { Capture } from './store.js';
export type { Reply, Script } from './script.js';

export interface Options {
  out?: string;
  mode?: 'scripted' | 'echo' | 'proxy';
  script?: Script;
  echo?: string;
  lanes?: Record<string, string>;
  upstream?: string;
  upstreamKeyEnv?: string;
  tokenizer?: string;
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function error(message: string) {
  return { error: { message, type: 'bench_error' } };
}

async function body(req: IncomingMessage) {
  const buffers: Buffer[] = [];
  for await (const chunk of req) buffers.push(chunk);
  return Buffer.concat(buffers).toString('utf8');
}

function parse(raw: string): Data {
  const value: unknown = JSON.parse(raw);
  if (!object(value)) throw new Error('Expected object');
  return value;
}

function sessionFrom(data: Data, initial?: Script) {
  const { name = randomUUID(), script, script_path: path } = data;
  if (typeof name !== 'string' || !name.trim()) throw new Error('Invalid session name');
  if (path !== undefined) {
    if (typeof path !== 'string' || script !== undefined || !statSync(path).isFile())
      throw new Error('Invalid path');
    return new Session(name, readFileSync(path, 'utf8'));
  }
  if (script !== undefined && typeof script !== 'string' && !Array.isArray(script))
    throw new Error('Invalid script');
  return new Session(name, script ?? initial);
}

export async function createBench(options: Options = {}) {
  const { mode = 'scripted', out = 'captures.jsonl', echo = 'MORS Bench echo', tokenizer } = options;
  const lanes = new Map(Object.entries(options.lanes ?? { 'bench-main': 'main', 'bench-aux': 'aux' }));
  if (!lanes.size || [...lanes].some(([model, lane]) => !model || !/^[\w.-]+$/.test(lane))) {
    throw new Error('Invalid model to lane map');
  }
  if (!['scripted', 'echo', 'proxy'].includes(mode)) throw new Error('Invalid mode');
  if (mode === 'proxy' && !options.upstream) throw new Error('Expected HTTP(S) upstream URL');
  const proxy = mode === 'proxy' ? upstream(options.upstream!, options.upstreamKeyEnv ?? '') : undefined;
  const count = tokenizer ? loadTokenizer(tokenizer) : undefined;
  let active = new Session(randomUUID(), options.script);
  const store = await openStore(out);

  async function control(req: IncomingMessage, res: ServerResponse, url: URL, signal: AbortSignal) {
    switch (req.method + ' ' + url.pathname) {
      case 'GET /_bench/health':
        return json(res, 200, { ok: true, mode, session: active.name });
      case 'POST /_bench/session':
      case 'POST /_bench/reset': {
        try {
          const raw = await body(req);
          const reset = url.pathname.endsWith('/reset');
          active = sessionFrom(raw ? parse(raw) : {}, reset ? active.script : options.script);
          return json(res, 200, { session: active.name });
        } catch {
          return json(res, 400, error('Invalid session name, script or script_path'));
        }
      }
      case 'GET /_bench/captures': {
        const name = url.searchParams.get('session') ?? active.name;
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
        });
        for await (const { line, record } of records(out)) {
          if (record.session === name) await write(res, line + '\n', signal);
        }
        res.end();
        return;
      }
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const { signal } = controller;
    const url = new URL('http://bench' + (req.url || '/'));
    const method = req.method ?? 'GET';
    const blocked = req.headers.origin !== undefined && req.headers.origin !== 'http://' + req.headers.host;
    const isControl = url.pathname.startsWith('/_bench/');
    if (isControl && !blocked) {
      await control(req, res, url, signal);
      if (res.headersSent || res.writableEnded) return;
    }
    const session = active;
    const { api, route, lane } = resolveRoute(url.pathname, method, lanes);
    const record: Capture = {
      format: 'mors.bench.capture',
      version: '0.1',
      seq: store.next(),
      session: session.name,
      method,
      route: url.pathname,
      lane: lane ?? 'main',
      api,
      started_at: new Date().toISOString(),
      finished_at: '',
      request: { raw: '', headers: allowedHeaders(req), normalized: { params: {}, stream: false } },
      size: { characters: 0, estimated_tokens: 0 },
      status: 'error',
      response: {},
    };
    const keys = secrets(req, proxy?.key);
    let response: unknown;
    function fail(status: number, message: string) {
      record.response.http_status = status;
      record.response.error = message;
      response = error(message);
    }

    async function run() {
      if (blocked && isControl) {
        // Keep only a record of the denial. A control body can contain a script or file path.
        req.resume();
        return fail(403, 'Cross-origin access disabled');
      }
      const raw = await body(req);
      record.request.raw = raw;
      if (api === 'unknown') return fail(404, 'Unknown endpoint or method');
      if (blocked) return fail(403, 'Cross-origin access disabled');
      let input;
      try {
        input = normalize(method === 'GET' ? {} : parse(raw), api, route);
      } catch {
        return fail(400, 'Expected a JSON object with messages or prompt for this API');
      }
      record.request.normalized = input;
      const model = input.params.model;
      record.lane = lane ?? (typeof model === 'string' ? lanes.get(model) : undefined) ?? 'main';
      const text = promptText(input);
      const length = characters(text);
      record.size = { characters: length, estimated_tokens: Math.ceil(length / 4) };
      if (tokenizer && count) Object.assign(record.size, { tokenizer, tokens: count(text) });

      const metadata =
        api === 'kobold.tokencount'
          ? { value: record.size.tokens ?? record.size.estimated_tokens }
          : discovery(api, [...lanes.keys()]);
      if (proxy && !api.startsWith('openai.') && api !== 'anthropic.messages') {
        return fail(400, 'Proxy mode supports OpenAI and Anthropic routes only');
      }
      const result = metadata ? undefined : session.next(record.lane, matchText(input));
      if (result) record.call = result.call;
      if (proxy) {
        await proxy.forward(req, res, route, api, raw, record.response, signal, keys);
        record.status = 'proxied';
        return;
      }
      if (metadata) {
        record.status = mode === 'echo' ? 'echo' : 'scripted';
        record.response = { http_status: 200, body: metadata };
        response = metadata;
        return;
      }
      const selected = result?.selected;
      const reply = mode === 'echo' ? { text: echo } : selected?.reply;
      if (!reply) {
        record.status = 'unscripted';
        return fail(500, `No scripted reply matched lane ${record.lane}, call ${record.call}`);
      }
      const answer = prepare(api, reply, record.size.tokens ?? record.size.estimated_tokens);
      const output = wire(api, input.params, answer, reply.stream?.chunk_size);
      record.status = mode === 'echo' ? 'echo' : 'scripted';
      record.response = { http_status: 200, rule: mode === 'scripted' ? selected?.rule : undefined };
      if (input.stream) {
        const sent = { text: '', reasoning: '' };
        try {
          await sendStream(res, output.stream(), reply.stream, signal, sent);
        } catch (err) {
          // A stream may stop before the first delta or during a thinking block.
          Object.assign(record.response, {
            text: sent.text,
            reasoning: answer.reasoning === undefined ? undefined : sent.reasoning,
            planned: answer,
          });
          throw err;
        }
      } else {
        response = output.body;
      }
      Object.assign(record.response, answer);
    }

    try {
      await run();
    } catch {
      record.status = 'error';
      fail(
        res.headersSent ? res.statusCode : proxy ? 502 : 500,
        signal.aborted ? 'Client disconnected' : proxy ? 'Upstream request failed' : 'Request failed',
      );
      if (res.headersSent) res.destroy();
    }
    record.finished_at = new Date().toISOString();
    store.save(record, keys);
    if (!res.destroyed) {
      if (res.headersSent) res.end();
      else json(res, Number(record.response.http_status), response);
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch(() => {
      if (res.headersSent || res.destroyed) res.destroy();
      else json(res, 500, error('Bench could not process or record the request'));
    });
  });
}
