import { randomBytes, randomInt } from 'node:crypto';
import { Ajv } from 'ajv';
import { scanRun } from '@mors-rp/bench-metrics';
import { commentSchema, digestSchema, scoreSchema, type Vote, type Jury } from '@mors-rp/bench-report/jury';
import { sheet, type Passage } from './sheet.js';

export class JudgeError extends Error {}
/** Public shell only. The jury server authorizes and supplies a single blind assignment. */
export const onlineSheet = (embedded = false) => sheet('', [], true, embedded);
export interface Key {
  format: 'mors.bench.judge-key';
  version: '0.1';
  source_digest: string;
  packets: { id: string; items: { token: string; line: number }[] }[];
}
export interface Ballot {
  format: 'mors.bench.ballot';
  version: '0.1';
  packet: string;
  items: ({ token: string } & (Vote | { scores: null; comment: '' }))[];
}

const ajv = new Ajv({ ownProperties: true });
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const list = (items: unknown) => ({ type: 'array', minItems: 1, items });
const token = { type: 'string', pattern: '^[a-f0-9]{32}$' };
const version = { const: '0.1' };
const keyValid = ajv.compile<Key>(
  object({
    format: { const: 'mors.bench.judge-key' },
    version,
    source_digest: digestSchema,
    packets: list(
      object({
        id: token,
        items: list(
          object({ token, line: { type: 'integer', minimum: 2, maximum: Number.MAX_SAFE_INTEGER } }),
        ),
      }),
    ),
  }),
);
const ballotValid = ajv.compile<Ballot>(
  object({
    format: { const: 'mors.bench.ballot' },
    version,
    packet: token,
    items: list({
      oneOf: [
        object({ token, scores: scoreSchema, comment: commentSchema }),
        object({ token, scores: { type: 'null' }, comment: { const: '' } }),
      ],
    }),
  }),
);
const opaque = () => randomBytes(16).toString('hex');

function shuffled<T>(values: T[]) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

export interface Options {
  judges?: number;
  scenarios?: string[];
}

/** The private line map is separate even in memory. The renderer only receives opaque ids and dialogue. */
export async function prepare(path: string, { judges = 1, scenarios }: Options = {}) {
  if (!Number.isSafeInteger(judges) || judges < 1)
    throw new JudgeError('Expected a positive number of judges');
  const selected = scenarios && new Set(scenarios);
  const groups = new Map<string, { line: number; user: string; reply: string }[]>();
  const { suite, source_digest } = await scanRun(path, (row, _, line) => {
    if (row.result.status !== 'ok' || (selected && !selected.has(row.scenario_id))) return;
    const job = [row.model_id, row.scenario_id, row.seed].join('/');
    if (!groups.has(job)) groups.set(job, []);
    groups.get(job)!.push({
      line,
      user: row.mors?.user.content ?? row.user,
      reply: row.mors?.assistant?.content ?? row.result.assistant,
    });
  });
  if (
    selected &&
    (!selected.size ||
      selected.size !== scenarios!.length ||
      [...selected].some((id) => !suite.scenarios.some((s) => s.id === id)))
  )
    throw new JudgeError('Invalid, duplicate or unknown scenario selection');
  if (!groups.size) throw new JudgeError('No successful replies to judge');
  const key: Key = { format: 'mors.bench.judge-key', version: '0.1', source_digest, packets: [] };
  const sheets: { filename: string; html: string }[] = [];
  let order = [...groups.values()];
  for (let i = 0; i < judges; i++) {
    // Balance first position over each group of jurors while keeping narrative order.
    if (i % order.length === 0) order = shuffled(order);
    else order.push(order.shift()!);
    const packet: Key['packets'][number] = { id: opaque(), items: [] };
    const scenes: Passage[][] = order.map((turns) =>
      turns.map(({ line, user, reply }) => {
        const token = opaque();
        packet.items.push({ line, token });
        return { token, user, reply };
      }),
    );
    key.packets.push(packet);
    sheets.push({
      filename: 'sheet-' + String(i + 1).padStart(3, '0') + '.judge.html',
      html: sheet(packet.id, scenes),
    });
  }
  return { key, sheets };
}

/** Each issued packet can contribute at most one complete ballot. A skip is explicit and has no score. */
export function collect(key: unknown, ballots: unknown[]): Jury {
  if (!keyValid(key)) throw new JudgeError('Invalid organizer key');
  if (!ballots.length) throw new JudgeError('No ballots supplied');
  const byLine = new Map<number, Vote[]>(key.packets[0]!.items.map(({ line }) => [line, []]));
  const issued = new Map<string, Map<string, number>>();
  const tokens = new Set<string>();
  for (const p of key.packets) {
    const lines = new Set(p.items.map((item) => item.line));
    if (issued.has(p.id) || lines.size !== p.items.length || lines.size !== byLine.size)
      throw new JudgeError('Inconsistent organizer key');
    const lookup = new Map<string, number>();
    for (const { line, token } of p.items) {
      if (tokens.has(token) || !byLine.has(line)) throw new JudgeError('Inconsistent organizer key');
      tokens.add(token);
      lookup.set(token, line);
    }
    issued.set(p.id, lookup);
  }
  for (const [index, b] of ballots.entries()) {
    if (!ballotValid(b)) throw new JudgeError('Invalid ballot at position ' + (index + 1));
    const lookup = issued.get(b.packet);
    if (!lookup) throw new JudgeError('Duplicate or foreign ballot at position ' + (index + 1));
    issued.delete(b.packet);
    for (const item of b.items) {
      const line = lookup.get(item.token);
      if (!line) throw new JudgeError('Duplicate or foreign response in ballot ' + (index + 1));
      lookup.delete(item.token);
      if (item.scores !== null) byLine.get(line)!.push({ scores: item.scores, comment: item.comment.trim() });
    }
    if (lookup.size) throw new JudgeError('Incomplete ballot at position ' + (index + 1));
  }
  // Do not preserve a juror's ordinal across comments on different replies.
  const items = Array.from(byLine, ([line, votes]) => ({ line, votes: shuffled(votes) })).sort(
    (a, b) => a.line - b.line,
  );
  return {
    format: 'mors.bench.jury',
    version: '0.1',
    source_digest: key.source_digest,
    assigned: key.packets.length,
    received: ballots.length,
    items,
  };
}
