import { appendFileSync, closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { IncomingMessage } from 'node:http';
import type { Api, Data, Normalized } from './normalize.js';
import { credential, maskPayload, maskText, REDACTED, type Mask } from './privacy.js';

export interface Capture {
  format: 'mors.bench.capture';
  version: '0.1';
  seq: number;
  session: string;
  lane: string;
  call?: number;
  route: string;
  method: string;
  api: Api;
  started_at: string;
  finished_at: string;
  request: { raw: string; headers: Data; normalized: Normalized };
  size: { characters: number; estimated_tokens: number; tokenizer?: string; tokens?: number };
  response: Data;
  status: 'scripted' | 'proxied' | 'echo' | 'unscripted' | 'error';
}

export function allowedHeaders(req: IncomingMessage) {
  const headers: Data = {};
  for (const name of ['user-agent', 'anthropic-version', 'content-type']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  return headers;
}

// The proxy has already sanitized its wire body before sending it to the client.
function serialize(record: Capture, keys: Mask[]) {
  return JSON.stringify(record, function (name, value) {
    if (this === record && name !== 'route') return value;
    if (this === record.response && (name === 'finish' || name === 'raw')) return value;
    if (this === record.request && name === 'raw') return maskPayload(value, keys);
    if (credential.test(name)) return REDACTED;
    return typeof value === 'string' ? maskText(value, keys) : value;
  });
}

export async function* records(path: string) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const record = JSON.parse(line) as Capture;
      if (
        record.format !== 'mors.bench.capture' ||
        record.version !== '0.1' ||
        !Number.isSafeInteger(record.seq)
      ) {
        throw new Error('Invalid capture file');
      }
      yield { line, record };
    }
  } finally {
    lines.close();
  }
}

export async function openStore(path: string) {
  const fd = openSync(path, 'a+', 0o600);
  let needsNewline = false;
  try {
    const length = statSync(path).size;
    if (length) {
      const last = Buffer.alloc(1);
      readSync(fd, last, 0, 1, length - 1);
      needsNewline = last[0] !== 10;
    }
  } finally {
    closeSync(fd);
  }
  let seq = 0;
  for await (const { record } of records(path)) seq = Math.max(seq, record.seq);
  return {
    next: () => ++seq,
    save(record: Capture, keys: Mask[]) {
      appendFileSync(path, (needsNewline ? '\n' : '') + serialize(record, keys) + '\n', { mode: 0o600 });
      needsNewline = false;
    },
  };
}
