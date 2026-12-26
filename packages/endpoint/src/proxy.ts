import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Api, Data } from './normalize.js';
import { write } from './wire.js';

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
      const type = response.headers.get('content-type') ?? 'application/octet-stream';
      capture.http_status = response.status;
      capture.content_type = type;
      res.writeHead(response.status, { 'content-type': type, 'cache-control': 'no-store' });
      res.flushHeaders();
      const decoder = new TextDecoder();
      let body = '';
      try {
        if (response.body) {
          for await (const chunk of response.body) {
            body += decoder.decode(chunk, { stream: true });
            await write(res, chunk, signal);
          }
        }
      } finally {
        capture.raw = body + decoder.decode();
      }
    },
  };
}
