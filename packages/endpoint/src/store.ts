import { appendFileSync, closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { IncomingMessage } from 'node:http';
import type { Api, Data, Normalized } from './normalize.js';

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

export function secrets(req: IncomingMessage, key?: string) {
  const values = [key];
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value !== 'string' || !/authorization|api[-_]?key|token|secret/i.test(name)) continue;
    values.push(value, value.replace(/^(Bearer|Basic)\s+/i, ''));
  }
  return [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => b.length - a.length);
}

const credential = /^(?:(?:proxy[-_])?authorization|(?:x[-_])?api[-_]?key|access[-_]?token|auth[-_]?token)$/i;
const rawCredential =
  /("(?:(?:proxy[-_])?authorization|(?:x[-_])?api[-_]?key|access[-_]?token|auth[-_]?token)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi;

// Filter once, at the single boundary used for both persistence and runner reads.
function serialize(record: Capture, keys: string[]) {
  const patterns = keys.map((key) => {
    if (key.length >= 8) return key;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(?<![\\w-])' + escaped + '(?![\\w-])', 'g');
  });
  // A dummy key such as "bench" must never change the schema ID or a session counter.
  return JSON.stringify(record, function (name, value) {
    if (this === record && name !== 'route') return value;
    if (this === record.response && name === 'finish') return value;
    if (credential.test(name)) return '[REDACTED]';
    if (typeof value !== 'string') return value;
    let clean = value.replace(rawCredential, '$1"[REDACTED]"');
    for (const pattern of patterns) clean = clean.replaceAll(pattern, '[REDACTED]');
    return clean;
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
    save(record: Capture, keys: string[]) {
      appendFileSync(path, (needsNewline ? '\n' : '') + serialize(record, keys) + '\n', { mode: 0o600 });
      needsNewline = false;
    },
  };
}
