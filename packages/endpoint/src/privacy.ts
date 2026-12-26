import type { IncomingMessage } from 'node:http';

export const REDACTED = '[REDACTED]';
export const credential =
  /^(?:(?:proxy[-_]?)?authorization|(?:x[-_]?)?(?:api[-_]?key|access[-_]?token|auth[-_]?token|refresh[-_]?token|api[-_]?secret))$/i;

// Local frontends frequently use generic words as required API-key placeholders.
// Keep these words in ordinary text, while still removing credential fields and
// complete authorization headers. Upstream credentials are never exempt.
const placeholders = new Set([
  'test',
  'bench',
  'dummy',
  'fake',
  'local',
  'none',
  'null',
  'unused',
  'no-key',
  'not-needed',
]);
export type Mask = string | RegExp;

export function secrets(req: IncomingMessage, upstreamKey?: string) {
  const values = new Set<string>();
  if (upstreamKey) values.add(upstreamKey);
  for (const [name, value] of Object.entries(req.headers)) {
    if (!credential.test(name) || typeof value !== 'string' || !value) continue;
    const token = value.replace(/^(Bearer|Basic)\s+/i, '');
    if (token !== value) values.add(value);
    if (token && !placeholders.has(token.toLowerCase())) values.add(token);
  }
  return [...values]
    .sort((a, b) => b.length - a.length)
    .map((token): Mask => {
      if (token.length >= 8 || token === upstreamKey) return token;
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(?<![\\w-])' + escaped + '(?![\\w-])', 'g');
    });
}

export function maskText(value: string, keys: Mask[]) {
  for (const key of keys) value = value.replaceAll(key, REDACTED);
  return value;
}

// Work on JSON tokens so that masking never reprints unrelated numbers,
// whitespace, escaped strings or duplicate properties. Decode before matching.
export function maskPayload(raw: string, keys: Mask[]) {
  if (!/^[\[{"]/.test(raw.trimStart())) return maskText(raw, keys);
  const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\]:,]|\s+|[^\s{}\[\]:,"]+/gy;
  let result = '',
    copied = 0,
    sensitive = false,
    depth = 0;
  while (tokens.lastIndex < raw.length) {
    const match = tokens.exec(raw);
    if (!match) return REDACTED;
    const token = match[0];
    if (/^\s/.test(token)) continue;
    if (depth) {
      if (token === '{' || token === '[') depth++;
      if (token === '}' || token === ']') depth--;
      copied = tokens.lastIndex;
      continue;
    }
    if (sensitive) {
      if (token === ':') continue;
      result += raw.slice(copied, match.index) + JSON.stringify(REDACTED);
      copied = tokens.lastIndex;
      sensitive = false;
      if (token === '{' || token === '[') depth = 1;
      continue;
    }
    if (!token.startsWith('"')) {
      if (
        maskText(token, keys) !== token &&
        !/^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token)
      )
        return REDACTED;
      continue;
    }
    let decoded: string;
    try {
      decoded = token.includes('\\') ? JSON.parse(token) : token.slice(1, -1);
    } catch {
      return REDACTED;
    }
    const clean = maskText(decoded, keys);
    if (decoded !== clean) {
      result += raw.slice(copied, match.index) + JSON.stringify(clean);
      copied = tokens.lastIndex;
    }
    if (credential.test(decoded)) {
      let i = tokens.lastIndex;
      while (i < raw.length && /\s/.test(raw[i]!)) i++;
      sensitive = raw[i] === ':';
    }
  }
  // An incomplete credential value must not escape through a malformed request.
  if (sensitive || depth) return REDACTED;
  return result + raw.slice(copied);
}
