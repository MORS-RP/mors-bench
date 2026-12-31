import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Ajv } from 'ajv';
import type { Suite } from '@mors-rp/bench-runner';
import type { Lore, Variables } from './trace.js';
import { hidden } from './trace.js';
import { answer, normalize, occurrences, recalled, repeatedAcross, words } from './text.js';
export { normalize } from './text.js';

export class MetricsError extends Error {}

interface Range {
  min?: number;
  max?: number;
}

interface Check {
  scenario_id: string;
  turn: number;
  delivered?: string[];
  absent?: string[];
  state_after?: Record<string, unknown>;
  contains?: string[];
  excludes?: string[];
  exact_answer?: string;
  contains_any?: string[][];
  occurrence_count?: (Range & { phrase: string })[];
  word_count?: Range;
  line_count?: Range;
  memory_recall?: string[];
  cross_turn_repetition?: number;
}

export interface Expectations {
  format: 'mors.bench.expectations';
  version: '0.1';
  suite_id: string;
  checks: Check[];
}

const valid = new Ajv().compile<Expectations>(
  JSON.parse(readFileSync(new URL('../schemas/expectations.schema.json', import.meta.url), 'utf8')),
);

export const kinds = [
  'delivered',
  'absent',
  'state_after',
  'contains',
  'excludes',
  'exact_answer',
  'contains_any',
  'occurrence_count',
  'word_count',
  'line_count',
  'memory_recall',
  'cross_turn_repetition',
] as const;
type Kind = (typeof kinds)[number];
export interface Outcome {
  kind: Kind;
  target: string;
  status: 'passed' | 'failed' | 'unknown';
}

export function prepare(input: unknown, suite: Suite) {
  const index = new Map<string, Check>();
  if (input === undefined) return index;
  if (!valid(input))
    throw new MetricsError('Invalid expectations at ' + (valid.errors![0]!.instancePath || '/'));
  if (input.suite_id !== suite.id) throw new MetricsError('Expectations belong to another suite');
  for (const [i, c] of input.checks.entries()) {
    const scenario = suite.scenarios.find((s) => s.id === c.scenario_id);
    const key = c.scenario_id + '/' + c.turn;
    if (!scenario || c.turn > scenario.turns.length || index.has(key))
      throw new MetricsError('Unknown or duplicate scenario turn at checks/' + i);
    if (!scenario.mors && (c.delivered || c.absent || c.state_after))
      throw new MetricsError('MORS checks need a MORS scenario at checks/' + i);
    const literals = [...(c.contains ?? []), ...(c.excludes ?? [])].map(normalize);
    if (c.delivered?.some((ref) => c.absent?.includes(ref)) || new Set(literals).size !== literals.length)
      throw new MetricsError('Duplicate or contradictory expectations at checks/' + i);
    const fail = (why: string) => {
      throw new MetricsError(why + ' at checks/' + i);
    };
    if (c.exact_answer !== undefined && !answer(c.exact_answer))
      fail('Enter an answer, not only punctuation');
    if (c.cross_turn_repetition !== undefined && c.turn === 1) fail('Repetition needs an earlier reply');
    for (const range of [c.word_count, c.line_count, ...(c.occurrence_count ?? [])])
      if (range && range.min !== undefined && range.max !== undefined && range.min > range.max)
        fail('Minimum cannot exceed maximum');
    const phrases = (list: string[]) => {
      const keys = list.map((text) => words(text).join(' '));
      if (keys.some((k) => !k) || new Set(keys).size !== keys.length)
        fail('Use distinct phrases containing words or numbers');
      return keys;
    };
    phrases(c.memory_recall ?? []);
    phrases((c.occurrence_count ?? []).map((r) => r.phrase));
    const groups = (c.contains_any ?? []).map((options) => JSON.stringify(phrases(options).sort()));
    if (new Set(groups).size !== groups.length) fail('Duplicate alternative group');
    index.set(key, c);
  }
  return index;
}

export function evaluate(
  check: Check | undefined,
  lore: Lore | null,
  after: Variables | null,
  text: string,
  previous: ReadonlySet<string> = new Set(),
) {
  const out: Outcome[] = [];
  if (!check) return out;
  const reply = normalize(text);
  function add(kind: Kind, target: string, pass: boolean | null) {
    out.push({ kind, target, status: pass === null ? 'unknown' : pass ? 'passed' : 'failed' });
  }
  for (const kind of ['delivered', 'absent'] as const) {
    for (const ref of check[kind] ?? []) {
      const entry = lore?.entries.find((e) => e.ref === ref);
      add(kind, ref, entry ? (entry.result === 'delivered') === (kind === 'delivered') : null);
    }
  }
  for (const [name, value] of Object.entries(check.state_after ?? {})) {
    const actual = after?.get(name);
    add(
      'state_after',
      name,
      !after || hidden(actual) ? null : after.has(name) && isDeepStrictEqual(actual, value),
    );
  }
  for (const kind of ['contains', 'excludes'] as const) {
    check[kind]?.forEach((literal, i) =>
      add(kind, String(i + 1), reply.includes(normalize(literal)) === (kind === 'contains')),
    );
  }
  if (check.exact_answer !== undefined) add('exact_answer', '1', answer(text) === answer(check.exact_answer));
  const tokens = words(text);
  check.contains_any?.forEach((group, i) =>
    add(
      'contains_any',
      String(i + 1),
      group.some((phrase) => occurrences(tokens, words(phrase)) > 0),
    ),
  );
  check.memory_recall?.forEach((target, i) => add('memory_recall', String(i + 1), recalled(tokens, target)));
  function count(kind: Kind, range: Range, measured: number, prefix = '') {
    const { min = 0, max = Infinity } = range;
    const goal = min === max ? String(min) : max === Infinity ? min + '+' : min + '–' + max;
    add(kind, prefix + measured + ' (expected ' + goal + ')', measured >= min && measured <= max);
  }
  check.occurrence_count?.forEach((rule, i) =>
    count('occurrence_count', rule, occurrences(tokens, words(rule.phrase)), '#' + (i + 1) + ' · '),
  );
  if (check.word_count) count('word_count', check.word_count, tokens.length);
  if (check.line_count)
    count(
      'line_count',
      check.line_count,
      text.split(/\r\n?|[\n\u2028\u2029]/u).filter((line) => line.trim()).length,
    );
  if (check.cross_turn_repetition !== undefined) {
    const size = check.cross_turn_repetition;
    add('cross_turn_repetition', size + ' consecutive words', !repeatedAcross(tokens, previous, size));
  }
  return out;
}

export function checkSummary(
  index: Map<string, Check>,
  outcomes: Outcome[],
  copies: number,
  scenario?: string,
) {
  const result = {} as Record<
    Kind,
    {
      planned: number;
      passed: number;
      failed: number;
      unknown: number;
      unobserved: number;
      pass_rate: number | null;
    }
  >;
  for (const kind of kinds) {
    let planned = 0;
    for (const c of index.values()) {
      if (scenario && c.scenario_id !== scenario) continue;
      const value = c[kind];
      if (value === undefined) continue;
      const n =
        kind === 'state_after' ? Object.keys(c.state_after!).length : Array.isArray(value) ? value.length : 1;
      planned += n * copies;
    }
    const group = { planned, passed: 0, failed: 0, unknown: 0, unobserved: planned };
    for (const o of outcomes)
      if (o.kind === kind) {
        group[o.status]++;
        group.unobserved--;
      }
    const known = group.passed + group.failed;
    result[kind] = { ...group, pass_rate: known ? group.passed / known : null };
  }
  return result;
}
