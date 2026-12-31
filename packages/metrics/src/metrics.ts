import { createHash } from 'node:crypto';
import { scanJournal, type Suite, type Turn, type Model } from '@mors-rp/bench-runner';
import { checkSummary, evaluate, MetricsError, normalize, prepare } from './checks.js';
import { measureTrace, type Decision, type Variables } from './trace.js';

export { MetricsError, prepare as validateExpectations, type Expectations } from './checks.js';
export { markdown } from './markdown.js';

interface Dialogue {
  replies: Set<string>;
  after: Variables | null;
}

// Three non-overlapping occurrences of the same six words are a review signal.
function repeatedPhrase(reply: string) {
  const words = reply.match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Map<string, { count: number; end: number }>();
  for (let i = 0; i + 6 <= words.length; i++) {
    const phrase = words.slice(i, i + 6).join(' ');
    const hit = seen.get(phrase);
    if (!hit) seen.set(phrase, { count: 1, end: i + 6 });
    else if (i >= hit.end) {
      if (++hit.count === 3) return true;
      hit.end = i + 6;
    }
  }
  return false;
}

type Index = ReturnType<typeof prepare>;
function measure(row: Turn, model: Model, dialogue: Dialogue, index: Index, line: number) {
  const { model_id, scenario_id, seed, turn, duration_ms, result, mors } = row;
  const key = { line, model_id, scenario_id, seed, turn, duration_ms };
  if (result.status === 'error') return { ...key, ...result };
  const text = mors?.assistant?.content ?? result.assistant;
  const reply = normalize(text);
  let trace;
  try {
    trace = mors ? measureTrace(mors, dialogue.after) : null;
  } catch {
    throw new MetricsError('Invalid or unsupported MORS Trace at result line ' + line);
  }
  const { prompt_tokens, completion_tokens, finish_reason } = result;
  const limit = model.context_tokens === undefined ? null : model.context_tokens - model.max_tokens;
  const context = {
    prompt_tokens,
    completion_tokens,
    prompt_limit: limit,
    prompt_fraction: prompt_tokens === null || limit === null ? null : prompt_tokens / limit,
    headroom: prompt_tokens === null || limit === null ? null : limit - prompt_tokens,
    engine: trace?.engine ?? null,
  };
  const behaviour = {
    characters: Array.from(text).length,
    empty: !reply,
    repeated_reply: !!reply && dialogue.replies.has(reply),
    repeated_phrase: repeatedPhrase(reply),
    finish:
      finish_reason === null
        ? null
        : ['length', 'max_tokens'].includes(finish_reason)
          ? 'length'
          : finish_reason === 'stop'
            ? 'stop'
            : 'other',
    at_token_cap: completion_tokens === null ? null : completion_tokens >= model.max_tokens,
  };
  dialogue.after = trace?.after ?? null;
  const lore = trace?.lore ?? null;
  const checks = evaluate(index.get(scenario_id + '/' + turn), lore, dialogue.after, text, dialogue.replies);
  dialogue.replies.add(reply);
  return { ...key, status: 'ok' as const, context, behaviour, lore, state: trace?.state ?? null, checks };
}

type Attempt = ReturnType<typeof measure>;
type Success = Extract<Attempt, { status: 'ok' }>;
function stats(values: (number | null)[]) {
  const known = values.filter((x) => x !== null).sort((a, b) => a - b);
  const n = known.length;
  const total = n ? known.reduce((a, b) => a + b, 0) : null;
  return {
    n,
    total,
    mean: total === null ? null : total / n,
    p50: known[Math.ceil(n * 0.5) - 1] ?? null,
    p95: known[Math.ceil(n * 0.95) - 1] ?? null,
    max: known.at(-1) ?? null,
  };
}
function counts(keys: string[]) {
  const result = new Map<string, number>();
  for (const key of keys) result.set(key, (result.get(key) ?? 0) + 1);
  return Object.fromEntries(result);
}
function loreSummary(rows: Success[]) {
  const lore = rows.map((r) => r.lore).filter((l) => l !== null);
  if (!lore.length) return null;
  // Binding names are local to a scenario. Two submissions can use the same reference.
  const byRef = new Map<string, { scenario_id: string; ref: string; entries: Decision[] }>();
  for (const { scenario_id, lore } of rows) {
    for (const e of lore?.entries ?? []) {
      const key = scenario_id + '/' + e.ref;
      if (!byRef.has(key)) byRef.set(key, { scenario_id, ref: e.ref, entries: [] });
      byRef.get(key)!.entries.push(e);
    }
  }
  return {
    turns: lore.length,
    ...decisions(lore.flatMap((l) => l.entries)),
    delivery_units: stats(lore.map((l) => l.delivery_units)),
    by_ref: Array.from(byRef.values(), ({ scenario_id, ref, entries }) => ({
      scenario_id,
      ref,
      observed: entries.length,
      ...decisions(entries),
    })),
  };
}
function decisions(entries: Decision[]) {
  return {
    activated: entries.filter((e) => e.activated).length,
    delivered: entries.filter((e) => e.result === 'delivered').length,
    fired_empty: entries.filter((e) => e.result === 'fired_empty').length,
    stopped: counts(entries.flatMap((e) => (e.reason === null ? [] : [e.reason]))),
  };
}
function stateSummary(rows: Success[]) {
  const states = rows.map((r) => r.state).filter((s) => s !== null);
  if (!states.length) return null;
  const carry = states.map((s) => s.carry).filter((c) => c !== null);
  return {
    commits: states.length,
    capture_errors: states.reduce((n, s) => n + s.capture_errors, 0),
    changes: states.reduce((n, s) => n + s.transition.changed.length, 0),
    unknown_changes: states.reduce((n, s) => n + s.transition.unknown, 0),
    carry: {
      boundaries: carry.length,
      equal: carry.reduce((n, c) => n + c.equal, 0),
      changed: carry.reduce((n, c) => n + c.changed.length, 0),
      unknown: carry.reduce((n, c) => n + c.unknown, 0),
      user_updated: carry.reduce((n, c) => n + c.user_updated.length, 0),
    },
  };
}

function summarize(attempts: Attempt[], index: Index, copies: number, scenario?: string) {
  const rows = attempts.filter((r) => r.status === 'ok');
  const context = rows.map((r) => r.context);
  const engine = context.map((c) => c.engine).filter((e) => e !== null);
  const behaviour = rows.map((r) => r.behaviour);
  const { total: _, ...prompt_fraction } = stats(context.map((c) => c.prompt_fraction));
  return {
    successful_turns: rows.length,
    failed_attempts: attempts.length - rows.length,
    errors: counts(attempts.flatMap((r) => (r.status === 'error' ? [r.error] : []))),
    duration_ms: stats(rows.map((r) => r.duration_ms)),
    context: {
      prompt_tokens: stats(context.map((c) => c.prompt_tokens)),
      completion_tokens: stats(context.map((c) => c.completion_tokens)),
      prompt_fraction,
      over_prompt_limit: context.filter((c) => c.headroom !== null && c.headroom < 0).length,
      engine: engine.length
        ? {
            tokenizer: 'codepoints/4',
            used: stats(engine.map((e) => e.used)),
            by_source: {
              lore: engine.reduce((n, e) => n + e.by_source.lore, 0),
              history: engine.reduce((n, e) => n + e.by_source.history, 0),
              examples: engine.reduce((n, e) => n + e.by_source.examples, 0),
              blocks: engine.reduce((n, e) => n + e.by_source.blocks, 0),
              other: engine.reduce((n, e) => n + e.by_source.other, 0),
            },
            overflows: engine.filter((e) => e.overflowed).length,
            trimmed_turns: engine.filter((e) => e.history_removed || e.examples_removed).length,
            history_removed: engine.reduce((n, e) => n + e.history_removed, 0),
            examples_removed: engine.reduce((n, e) => n + e.examples_removed, 0),
            units_removed: engine.reduce((n, e) => n + e.units_removed, 0),
          }
        : null,
    },
    lore: loreSummary(rows),
    state: stateSummary(rows),
    behaviour: {
      characters: stats(behaviour.map((b) => b.characters)),
      empty: behaviour.filter((b) => b.empty).length,
      repeated_replies: behaviour.filter((b) => b.repeated_reply).length,
      repeated_phrases: behaviour.filter((b) => b.repeated_phrase).length,
      finish: counts(behaviour.map((b) => b.finish ?? 'unknown')),
      at_token_cap: behaviour.filter((b) => b.at_token_cap).length,
    },
    checks: checkSummary(
      index,
      rows.flatMap((r) => r.checks),
      copies,
      scenario,
    ),
  };
}

/** Bind offline evaluations to the same validated plan and ordered attempts, regardless of check file. */
export async function scanRun(path: string, visit: (turn: Turn, suite: Suite, line: number) => void) {
  const hash = createHash('sha256');
  let line = 1;
  const journal = await scanJournal(path, (turn, suite) => {
    hash.update(JSON.stringify(turn)).update('\n');
    visit(turn, suite, ++line);
  });
  hash.update(JSON.stringify(journal.suite));
  return { ...journal, source_digest: hash.digest('hex') };
}

/** Analyze recorded attempts without loading assets, replaying templates or contacting a model. */
export async function analyze(path: string, expectations?: unknown) {
  let index: Index | undefined;
  const attempts: Attempt[] = [];
  const jobs = new Map<string, Dialogue>();
  const { suite, summary, runner_version, source_digest } = await scanRun(path, (row, suite, line) => {
    index ??= prepare(expectations, suite);
    const key = [row.model_id, row.scenario_id, row.seed].join('/');
    const dialogue = jobs.get(key) ?? { replies: new Set<string>(), after: null };
    const model = suite.models.find((m) => m.id === row.model_id)!;
    const attempt = measure(row, model, dialogue, index, line);
    attempts.push(attempt);
    if (attempt.status === 'ok') {
      if (row.turn === suite.scenarios.find((s) => s.id === row.scenario_id)!.turns.length) jobs.delete(key);
      else jobs.set(key, dialogue);
    }
  });
  const checks = index ?? prepare(expectations, suite);
  const groups = Object.groupBy(attempts, (a) => a.model_id);
  const models = suite.models.map((model) => {
    const rows = groups[model.id] ?? [];
    const scenarios = Object.groupBy(rows, (a) => a.scenario_id);
    return {
      model_id: model.id,
      context_tokens: model.context_tokens ?? null,
      max_tokens: model.max_tokens,
      totals: summarize(rows, checks, suite.seeds.length),
      scenarios: suite.scenarios.map((s) => ({
        scenario_id: s.id,
        planned_turns: s.turns.length * suite.seeds.length,
        totals: summarize(scenarios[s.id] ?? [], checks, suite.seeds.length, s.id),
      })),
    };
  });
  return {
    format: 'mors.bench.metrics' as const,
    version: '0.1' as const,
    suite_id: suite.id,
    source_digest,
    runner_version,
    summary,
    totals: summarize(attempts, checks, suite.seeds.length * suite.models.length),
    models,
    attempts,
  };
}

export type Report = Awaited<ReturnType<typeof analyze>>;
