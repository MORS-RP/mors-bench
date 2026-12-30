import { crc32 } from 'node:zlib';
import type { Input } from '@mors-rp/engine';
import { RunnerError, type Message } from './suite.js';

type JsonObject = Record<string, unknown>;
export function object(x: unknown): x is JsonObject {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function cardData(value: unknown) {
  if (
    !object(value) ||
    value.format ||
    (value.spec && !['chara_card_v2', 'chara_card_v3'].includes(String(value.spec)))
  )
    return;
  const data = value.data ?? value;
  if (object(data) && text(data.name).trim()) return data;
}

// Card PNGs store JSON in metadata. Never decode pixels or execute card extensions.
export function readCard(bytes: Buffer): JsonObject {
  if (!bytes.subarray(0, 8).equals(png)) {
    const data = cardData(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
    if (!data) throw new RunnerError('Expected a character card with a name');
    return data;
  }
  let legacy: JsonObject | undefined;
  for (let p = 8; p + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(p);
    const end = p + 8 + length;
    if (end + 4 > bytes.length) throw new RunnerError('Truncated card PNG');
    const type = bytes.toString('latin1', p + 4, p + 8);
    const data = bytes.subarray(p + 8, end);
    p = end + 4;
    if (type === 'IEND') break;
    if (type !== 'tEXt' && type !== 'iTXt') continue;
    const split = data.indexOf(0);
    const key = data.toString('latin1', 0, split);
    if (key !== 'ccv3' && key !== 'chara') continue;
    if (crc32(bytes.subarray(end - length - 4, end)) !== bytes.readUInt32BE(end)) continue;
    let start = split + 1;
    if (type === 'iTXt') {
      if (data[start] !== 0 || data[start + 1] !== 0) continue;
      const lang = data.indexOf(0, start + 2);
      const translated = data.indexOf(0, lang + 1);
      if (lang < 0 || translated < 0) continue;
      start = translated + 1;
    }
    const payload = data.toString('utf8', start).trim();
    try {
      const doc = cardData(
        JSON.parse(payload.startsWith('{') ? payload : Buffer.from(payload, 'base64').toString('utf8')),
      );
      if (doc && key === 'ccv3') return doc;
      if (doc) legacy = doc;
    } catch {
      /* Another chunk may contain a valid representation. */
    }
  }
  if (!legacy) throw new RunnerError('Missing or invalid chara/ccv3 PNG metadata');
  return legacy;
}

function dialogues(source: string, char: string, user: string) {
  const examples: Message[][] = [];
  for (const section of source.split(/^[ \t]*<start>[ \t]*\r?$/im)) {
    const messages: Message[] = [];
    for (const line of section.split(/\r?\n/)) {
      const colon = line.indexOf(':');
      const speaker = colon < 0 ? '' : line.slice(0, colon).trim().toLowerCase();
      const last = messages.at(-1);
      if (['{{char}}', '<char>', '<bot>', char.toLowerCase()].includes(speaker))
        messages.push({ role: 'assistant', content: line.slice(colon + 1).trimStart() });
      else if (['{{user}}', '<user>', user.toLowerCase()].includes(speaker))
        messages.push({ role: 'user', content: line.slice(colon + 1).trimStart() });
      else if (last) last.content += '\n' + line;
      else if (line.trim()) messages.push({ role: 'assistant', content: line });
    }
    if (messages.length) examples.push(messages);
  }
  return examples;
}

export function projectCard(data: JsonObject, user: string): NonNullable<Input['card']> {
  const name = text(data.name).trim();
  const extensions = object(data.extensions) ? data.extensions : {};
  const depth = data.depth_prompt ?? extensions.depth_prompt;
  const card: NonNullable<Input['card']> = {
    name,
    description: text(data.description),
    personality: text(data.personality),
    scenario: text(data.scenario),
    system_prompt: text(data.system_prompt),
    post_history_instructions: text(data.post_history_instructions),
    tags: Array.isArray(data.tags) ? data.tags.filter((t): t is string => typeof t === 'string') : [],
    examples: dialogues(text(data.mes_example), name, user),
  };
  if (object(depth) && text(depth.prompt)) {
    const role = depth.role === 'user' || depth.role === 'assistant' ? depth.role : 'system';
    card.depth_prompt = {
      prompt: text(depth.prompt),
      role,
      depth:
        typeof depth.depth === 'number' && Number.isSafeInteger(depth.depth) && depth.depth >= 0
          ? depth.depth
          : 4,
      ...(typeof depth.order === 'number' && Number.isSafeInteger(depth.order) ? { order: depth.order } : {}),
    };
  }
  return card;
}

export function greeting(data: JsonObject, index: number, user: string) {
  const value =
    index === 0
      ? data.first_mes
      : Array.isArray(data.alternate_greetings)
        ? data.alternate_greetings[index - 1]
        : '';
  const content = object(value) ? text(value.text ?? value.content) : text(value);
  return content.replace(/\{\{\s*(user|char)\s*\}\}|<(bot|user|char)>/gi, (_, a, b) =>
    (a ?? b).toLowerCase() === 'user' ? user : text(data.name).trim(),
  );
}
