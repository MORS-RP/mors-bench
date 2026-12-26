import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Api, Data } from './normalize.js';
import { write } from './wire.js';
import { maskPayload, maskText, type Mask } from './privacy.js';

// A transport chunk may end in the middle of a code point, JSON escape or key.
// Buffer one SSE line at a time, retaining delimiters and event boundaries.
async function* safeBody(response: Response, keys: Mask[]) {
  if (!response.body) return;
  if (!/^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '')) {
    yield maskPayload(await response.text(), keys);
    return;
  }
  const cleanLine = (line: string) =>
    line.startsWith('data:') ? 'data:' + maskPayload(line.slice(5), keys) : maskText(line, keys);
  const decoder = new TextDecoder();
  let pending = '';
  for await (const bytes of response.body) {
    const text = decoder.decode(bytes, { stream: true });
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '\n' && text[i] !== '\r') continue;
      yield cleanLine(pending + text.slice(start, i)) + text[i];
      pending = '';
      start = i + 1;
    }
    pending += text.slice(start);
  }
  pending += decoder.decode();
  if (pending) yield cleanLine(pending);
}

export function upstream(base: string, env: string) {
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Expected HTTP(S) base URL without credentials or query');
  }
  const key = process.env[env];
  if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(env)) throw new Error('Missing upstream key');
  const root = base.replace(/\/+$/, '').replace(/\/v1$/, '');
  return {
    key,
    async forward(
      req: IncomingMessage,
      res: ServerResponse,
      route: string,
      api: Api,
      raw: string,
      capture: Data,
      signal: AbortSignal,
      keys: Mask[],
    ) {
      const headers = new Headers({ 'content-type': req.headers['content-type'] ?? 'application/json' });
      if (api === 'anthropic.messages') {
        headers.set('x-api-key', key);
        headers.set('anthropic-version', String(req.headers['anthropic-version'] ?? '2023-06-01'));
        if (req.headers['anthropic-beta'])
          headers.set('anthropic-beta', String(req.headers['anthropic-beta']));
      } else {
        headers.set('authorization', 'Bearer ' + key);
      }
      const response = await fetch(root + route, {
        method: req.method ?? 'POST',
        headers,
        ...(req.method === 'POST' ? { body: raw } : {}),
        redirect: 'manual',
        signal,
      });
      const type = maskText(response.headers.get('content-type') ?? 'application/octet-stream', keys);
      capture.http_status = response.status;
      capture.content_type = type;
      res.writeHead(response.status, { 'content-type': type, 'cache-control': 'no-store' });
      res.flushHeaders();
      let body = '';
      try {
        for await (const part of safeBody(response, keys)) {
          await write(res, part, signal);
          body += part;
        }
      } finally {
        capture.raw = body;
      }
    },
  };
}
