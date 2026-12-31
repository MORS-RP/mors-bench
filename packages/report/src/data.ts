import { checkLabel } from './findings.js';
import type { Report } from '@mors-rp/bench-metrics';
import { Ajv } from 'ajv';

export type Attempt = Report['attempts'][number];
export type Reply = Extract<Attempt, { status: 'ok' }>;
export interface Personalization {
  author?: string;
  title?: string;
  scenarios?: string[];
}
export interface Participant extends Personalization {
  id: string;
  scenarios: string[];
}
export class ReportError extends Error {}

// Only depend on the parts of the Metrics 0.1 projection used by the report.
// Ignore additional fields. Never serialize the input object into the document.
const ajv = new Ajv({ ownProperties: true });
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
});
const list = (items: unknown, minItems = 0) => ({ type: 'array', items, minItems });
const nullable = (schema: unknown) => ({ anyOf: [schema, { type: 'null' }] });
const num = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const positive = { ...num, minimum: 1 };
const str = { type: 'string' };
const id = { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$' };
const flag = { type: 'boolean' };
const kinds = Object.keys(checkLabel);
const legacyKinds = ['delivered', 'absent', 'state_after', 'contains', 'excludes'];
const counts = object({ planned: num });
const scenario = object({
  scenario_id: id,
  planned_turns: positive,
  totals: object({
    checks: { ...object(Object.fromEntries(kinds.map((k) => [k, counts]))), required: legacyKinds },
  }),
});
const model = object({ model_id: id, scenarios: list(scenario, 1) });
const key = { model_id: id, scenario_id: id, seed: num, turn: positive, line: positive, duration_ms: num };
const engine = object({
  by_source: object({ lore: num, blocks: num, history: num, examples: num, other: num }),
  overflowed: flag,
  history_removed: num,
  examples_removed: num,
});
const success = object({
  ...key,
  status: { const: 'ok' },
  context: object({
    prompt_tokens: nullable(num),
    completion_tokens: nullable(num),
    prompt_limit: nullable(positive),
    engine: nullable(engine),
  }),
  behaviour: object({
    repeated_reply: flag,
    repeated_phrase: flag,
    empty: flag,
    at_token_cap: nullable(flag),
    finish: { enum: ['length', 'stop', 'other', null] },
  }),
  lore: nullable(
    object({
      entries: list(
        object({
          ref: str,
          result: { enum: ['delivered', 'stopped', 'fired_empty'] },
          reason: nullable(str),
          activated: flag,
        }),
      ),
    }),
  ),
  state: nullable(
    object({
      carry: nullable(object({ equal: num, unknown: num, user_updated: list(str), changed: list(str) })),
      transition: object({ changed: list(str) }),
      capture_errors: num,
    }),
  ),
  checks: list({
    type: 'object',
    required: ['kind', 'target', 'status'],
    properties: {
      kind: { enum: kinds },
      target: str,
      status: { enum: ['passed', 'failed', 'warning', 'unknown'] },
      scope: { enum: ['reply', 'speech'] },
      severity: { enum: ['error', 'warning'] },
    },
  }),
});
const failure = object({
  ...key,
  status: { const: 'error' },
  error: { enum: ['timeout', 'transport', 'invalid_response', 'http', 'interrupted'] },
});
const valid = ajv.compile<Report>(
  object({
    format: { const: 'mors.bench.metrics' },
    version: { const: '0.1' },
    suite_id: id,
    models: list(model, 1),
    attempts: list({ oneOf: [success, failure] }),
  }),
);
const label = { type: 'string', maxLength: 200, pattern: '\\S' };
const options = { author: label, title: label, scenarios: { ...list(id, 1), uniqueItems: true } };
const validOptions = ajv.compile<Personalization>({
  type: 'object',
  properties: options,
  additionalProperties: false,
});
const validParticipants = ajv.compile<Participant[]>(
  list(
    {
      type: 'object',
      properties: { ...options, id },
      required: ['id', 'scenarios'],
      additionalProperties: false,
    },
    1,
  ),
);

export function participants(input: unknown) {
  if (!validParticipants(input) || new Set(input.map((p) => p.id.toLowerCase())).size !== input.length)
    throw new ReportError('Use a list of participants with unique file ids and explicit scenarios');
  return input;
}
export function validate(input: unknown): Report {
  if (!valid(input)) throw new ReportError('Expected MORS Bench Metrics 0.1 JSON');
  const models = new Map(input.models.map((m) => [m.model_id, m]));
  const names = new Set(input.models[0]!.scenarios.map((s) => s.scenario_id));
  const lines = new Set<number>(),
    accepted = new Set<string>();
  if (models.size !== input.models.length) throw new ReportError('Duplicate model');
  for (const m of input.models) {
    const ids = new Set(m.scenarios.map((s) => s.scenario_id));
    if (
      ids.size !== names.size ||
      ids.size !== m.scenarios.length ||
      m.scenarios.some((s) => !names.has(s.scenario_id))
    )
      throw new ReportError('Inconsistent scenarios');
  }
  for (const a of input.attempts) {
    const k = [a.model_id, a.scenario_id, a.seed, a.turn].join('/');
    if (!models.has(a.model_id) || !names.has(a.scenario_id) || lines.has(a.line) || accepted.has(k))
      throw new ReportError('Inconsistent Metrics attempts');
    lines.add(a.line);
    if (a.status === 'ok') {
      if (
        a.checks.some(
          (c) =>
            (c.status === 'warning' && c.severity !== 'warning') ||
            (c.status === 'failed' && c.severity === 'warning'),
        )
      )
        throw new ReportError('Inconsistent check severity');
      accepted.add(k);
    }
  }
  return input;
}
export interface View {
  title: string;
  author: string | undefined;
  scenarios: string[];
  attempts: Attempt[];
  replies: Reply[];
  models: {
    id: string;
    planned: number;
    rows: Reply[];
    checks: number;
    passed: number;
    failed: number;
    warnings: number;
    diagnosticPassed: number;
    unknown: number;
    missing: number;
  }[];
}
export function view(report: Report, recipient: Personalization): View {
  if (!validOptions(recipient)) throw new ReportError('Invalid author, title or scenario selection');
  const ids = report.models[0]!.scenarios.map((s) => s.scenario_id);
  const scenarios = recipient.scenarios ?? ids;
  if (scenarios.some((id) => !ids.includes(id))) throw new ReportError('Unknown scenario selection');
  const selected = new Set(scenarios);
  const attempts = report.attempts.filter((a) => selected.has(a.scenario_id));
  const replies = attempts.filter((a) => a.status === 'ok');
  const models = report.models.map(({ model_id, scenarios }) => {
    const plans = scenarios.filter((s) => selected.has(s.scenario_id));
    const planned = plans.reduce((n, s) => n + s.planned_turns, 0);
    const checks = plans.reduce(
      (n, s) =>
        n +
        kinds.reduce(
          (total, k) => total + (s.totals.checks[k as keyof typeof s.totals.checks]?.planned ?? 0),
          0,
        ),
      0,
    );
    const rows = replies.filter((a) => a.model_id === model_id);
    const outcomes = rows.flatMap((a) => a.checks);
    const passed = outcomes.filter((c) => c.status === 'passed' && c.severity !== 'warning').length;
    const diagnosticPassed = outcomes.filter((c) => c.status === 'passed' && c.severity === 'warning').length;
    const warnings = outcomes.filter((c) => c.status === 'warning').length;
    const failed = outcomes.filter((c) => c.status === 'failed').length;
    if (rows.length > planned || outcomes.length > checks)
      throw new ReportError('Metrics exceed the test plan');
    return {
      id: model_id,
      planned,
      rows,
      checks,
      passed,
      failed,
      diagnosticPassed,
      warnings,
      unknown: outcomes.filter((c) => c.status === 'unknown').length,
      missing: checks - outcomes.length,
    };
  });
  const title = recipient.title ?? (recipient.scenarios ? scenarios.join(' · ') : report.suite_id);
  return { title, author: recipient.author, scenarios, models, attempts, replies };
}

export function esc(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
export const fmt = (n: number | null) => (n === null ? '—' : formatter.format(n));
export function mean(values: (number | null)[]) {
  const known = values.filter((v) => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
}
export function percent(n: number, d: number) {
  return d ? fmt((n * 100) / d) + '%' : '—';
}
export const colors = ['#b69afa', '#fb7185', '#6ee7b7', '#7dd3fc', '#fcd34d', '#f0abfc'];
export const color = (i: number) => colors[i] ?? `hsl(${(i * 137) % 360} 56% 43%)`;
export const dot = (shade: string) => `<i class="dot" style="background:${shade}"></i>`;
