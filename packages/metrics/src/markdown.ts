import type { Report } from './metrics.js';

type Totals = Report['totals'];
type Attempt = Report['attempts'][number];
const dash = '—';
const pct = (x: number | null) => (x === null ? dash : (100 * x).toFixed(1) + '%');
const label = (s: string) => s.replace(/[^a-zA-Z0-9._:/-]/gu, '?');

function notes(a: Attempt) {
  if (a.status === 'error') return [a.error];
  const { behaviour: b, context: c, state: s } = a;
  const items: string[] = [];
  if (b.finish === 'length') items.push('Length stop');
  else if (b.at_token_cap) items.push('At token cap');
  if (b.empty) items.push('Empty stored reply');
  if (b.repeated_reply) items.push('Repeated reply');
  if (b.repeated_phrase) items.push('Repeated phrase');
  if (c.headroom !== null && c.headroom < 0) items.push('Over prompt allowance');
  if (c.engine?.overflowed) items.push('Engine overflow');
  if (c.engine?.history_removed || c.engine?.examples_removed) items.push('Context trimmed');
  if (s?.capture_errors) items.push('Capture error');
  for (const name of s?.carry?.changed ?? []) items.push('Carry changed ' + label(name));
  for (const e of a.lore?.entries ?? []) {
    if (e.result !== 'delivered' && (e.activated || e.reason === 'budget_cut'))
      items.push(label(e.ref) + ' ' + label(e.reason ?? e.result));
  }
  for (const c of a.checks)
    if (c.status !== 'passed')
      items.push(c.status + (c.scope === 'speech' ? ' speech ' : ' ') + c.kind + ' ' + label(c.target));
  return items;
}

function measured(stat: Totals['context']['prompt_tokens'], n: number) {
  if (!stat.n) return dash;
  return String(stat.total) + (stat.n < n ? ' (' + stat.n + '/' + n + ')' : '');
}
function row(...cells: (number | string)[]) {
  return '| ' + cells.join(' | ') + ' |';
}

function detail(t: Totals) {
  const { state: s, lore: l, context: c, behaviour: b, duration_ms: ms } = t;
  const cap = c.completion_tokens.n ? `${b.at_token_cap}/${c.completion_tokens.n}` : dash;
  const lines = [
    [
      `Response time in ms · p50 ${ms.p50 ?? dash} · p95 ${ms.p95 ?? dash}`,
      `Repeated replies ${b.repeated_replies}`,
      `Repeated phrases ${b.repeated_phrases}`,
      `Length stops ${b.finish.length ?? 0}`,
      `Unknown finish ${b.finish.unknown ?? 0}`,
      `At token cap ${cap}`,
    ].join(' · '),
  ];
  if (c.engine) {
    const e = c.engine;
    lines.push(
      [
        `Engine estimate (codepoints/4) · Peak ${e.used.max}`,
        `Trimmed turns ${e.trimmed_turns}`,
        `History messages removed ${e.history_removed}`,
        `Examples removed ${e.examples_removed}`,
        `Overflows ${e.overflows}`,
      ].join(' · '),
    );
    lines.push(
      ['Engine units across turns', ...Object.entries(e.by_source).map(([k, n]) => `${k} ${n}`)].join(' · '),
    );
  }
  if (l) {
    lines.push(
      `Lore · Activated ${l.activated} · Delivered ${l.delivered} · Empty ${l.fired_empty} · Delivery units ${l.delivery_units.total}`,
    );
    if (l.by_ref.length)
      lines.push(
        [
          '| Scenario | Lore entry | Observed | Activated | Delivered | Reasons for stopping |',
          '| --- | --- | ---: | ---: | ---: | --- |',
          ...l.by_ref.map((e) =>
            row(
              e.scenario_id,
              label(e.ref),
              e.observed,
              e.activated,
              e.delivered,
              Object.entries(e.stopped)
                .map(([k, n]) => `${label(k)} × ${n}`)
                .join(', ') || dash,
            ),
          ),
        ].join('\n'),
      );
  }
  if (s) {
    const { carry } = s;
    lines.push(
      [
        `State · ${carry.boundaries} turn boundaries`,
        `${carry.equal} variables preserved`,
        `${carry.changed} changed across turns`,
        `${carry.user_updated} updated by user`,
        `${carry.unknown} unknown`,
        `${s.capture_errors} capture errors`,
      ].join(' · '),
    );
  }
  const checks = Object.entries(t.checks).filter(([, v]) => v.planned);
  if (checks.length) {
    lines.push(
      [
        '| Check | Technical passes | Errors | Diagnostic passes | Warnings | Unknown | Unobserved | Technical pass rate |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...checks.map(([k, v]) =>
          row(
            k,
            v.passed,
            v.failed,
            v.diagnostic_passed,
            v.warnings,
            v.unknown,
            v.unobserved,
            pct(v.pass_rate),
          ),
        ),
      ].join('\n'),
    );
  }
  return lines;
}

export function markdown(report: Report) {
  const { summary: s } = report;
  const lines = [
    '# MORS Bench · ' + report.suite_id,
    [
      `${s.completed}/${s.conversations} conversations complete`,
      `${s.failed} failed`,
      `${s.pending} pending`,
      `${s.successful_turns}/${s.turns} successful turns`,
      `${s.failed_attempts} failed attempts`,
    ].join(' · '),
    'Token counts come from the provider. Peak use reserves the configured reply allowance. A dash means no measurements.',
  ];
  for (const model of report.models) {
    lines.push(
      '## ' + model.model_id,
      [
        '| Scenario | Turns | Prompt tokens | Reply tokens | Peak use | Lore delivered / activated |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...model.scenarios.map(({ scenario_id, planned_turns, totals: t }) => {
          const n = t.successful_turns;
          return row(
            scenario_id,
            `${n}/${planned_turns}`,
            measured(t.context.prompt_tokens, n),
            measured(t.context.completion_tokens, n),
            pct(t.context.prompt_fraction.max),
            t.lore ? `${t.lore.delivered} / ${t.lore.activated}` : dash,
          );
        }),
      ].join('\n'),
      ...detail(model.totals),
    );
  }
  const flags = report.attempts.flatMap((a) => {
    const issues = notes(a);
    return issues.length ? [row(a.line, a.model_id, a.scenario_id, a.seed, a.turn, issues.join(' · '))] : [];
  });
  if (flags.length)
    lines.push(
      '## Review in the original journal',
      [
        '| Line | Model | Scenario | Seed | Turn | Observation |',
        '| ---: | --- | --- | ---: | ---: | --- |',
        ...flags,
      ].join('\n'),
    );
  return lines.join('\n\n') + '\n';
}
