import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Ajv } from 'ajv';
import type { Suite } from '@mors-rp/bench-runner';
import type { Lore, Variables } from './trace.js';
import { hidden } from './trace.js';

export class MetricsError extends Error {}

interface Check {
  scenario_id: string;
  turn: number;
  delivered?: string[];
  absent?: string[];
  state_after?: Record<string, unknown>;
  contains?: string[];
  excludes?: string[];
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

export function normalize(text: string) {
  return text.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

export const kinds = ['delivered', 'absent', 'state_after', 'contains', 'excludes'] as const;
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
    index.set(key, c);
  }
  return index;
}

export function evaluate(
  check: Check | undefined,
  lore: Lore | null,
  after: Variables | null,
  reply: string,
) {
  const out: Outcome[] = [];
  if (!check) return out;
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
      if (!scenario || c.scenario_id === scenario) planned += Object.keys(c[kind] ?? {}).length * copies;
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
