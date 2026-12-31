import type { Report } from '@mors-rp/bench-metrics';
import { esc, fmt, mean, percent, ReportError, validate, view, type Reply, type View } from './data.js';
import { checkLabel } from './findings.js';
import type { ReplyEvidence } from './report.js';

export interface ContextComparison {
  metrics: unknown;
  replies?: ReplyEvidence;
}
const slot = (a: Reply) => [a.scenario_id, a.seed, a.turn].join('/');
const label = (n: number) => (n % 1024 === 0 ? n / 1024 + 'K' : fmt(n));
const tally = (rows: Reply[]) => {
  const checks = rows.flatMap((r) => r.checks);
  const known = checks.filter((c) => c.severity !== 'warning' && c.status !== 'unknown');
  const passed = known.filter((c) => c.status === 'passed').length;
  const warnings = checks.filter((c) => c.status === 'warning').length;
  const pruned = rows.filter((r) => (r.context.engine?.history_removed ?? 0) > 0).length;
  return { passed, known: known.length, warnings, pruned };
};

function evidence(row: Reply, name: string, text?: ReplyEvidence) {
  const stats = tally([row]);
  const reply = text?.lookup(row);
  const request = text?.request?.(row);
  const quote = (kind: string, title: string, content?: string) =>
    content === undefined
      ? ''
      : `<div class="${kind}"><b>${title}</b><blockquote dir="auto">${esc(content || 'No text remained after processing.')}</blockquote></div>`;
  const flags = row.checks
    .filter((c) => c.status !== 'passed')
    .map(
      (c) =>
        `<div class="check ${c.status}">${c.status === 'failed' ? 'Technical error' : c.status === 'warning' ? 'Warning' : 'Unknown'} · ${esc(checkLabel[c.kind])}</div>`,
    )
    .join('');
  return `<article><h3>${name}</h3>
    ${quote('user-request', 'User request', request)}${quote('model-reply', 'Model reply', reply)}
    <div class="facts"><span>Prompt · ${fmt(row.context.prompt_tokens)}</span><span>Reply · ${fmt(row.context.completion_tokens)}</span><span>Checks · ${stats.known ? stats.passed + ' / ' + stats.known : '—'}</span></div>${flags}</article>`;
}

// Validate the run once per batch. Only look up dialogue after both sides have
// been narrowed to one participant. Journal line numbers differ between runs.
export function contextComparison(
  main: Report,
  replies: ReplyEvidence | undefined,
  extra?: ContextComparison,
) {
  if (!extra) return;
  const data = validate(extra.metrics);
  const trial = data.models[0]!;
  const base = main.models.find((m) => m.model_id === trial.model_id);
  const size = base?.context_tokens,
    larger = trial.context_tokens;
  if (
    !base ||
    data.suite_id !== main.suite_id ||
    data.models.length !== 1 ||
    !size ||
    !larger ||
    !Number.isSafeInteger(size) ||
    !Number.isSafeInteger(larger) ||
    size <= 0 ||
    larger <= size ||
    trial.max_tokens !== base.max_tokens ||
    base.scenarios.length !== trial.scenarios.length ||
    base.scenarios.some(
      (s, i) =>
        s.scenario_id !== trial.scenarios[i]?.scenario_id ||
        s.planned_turns !== trial.scenarios[i]?.planned_turns,
    )
  )
    throw new ReportError('Context experiment must match the scored profile and scenarios');
  if (extra.replies && (!data.source_digest || extra.replies.sourceDigest !== data.source_digest))
    throw new ReportError('Experimental replies belong to a different run');
  if (!!extra.replies !== !!replies || !!extra.replies?.request !== !!replies?.request)
    throw new ReportError('Use the same report privacy settings for both windows');
  const before = label(size),
    after = label(larger);
  return (v: View) => {
    const scored = v.models.find((m) => m.id === base.model_id)!;
    const trialRows = view(data, { scenarios: v.scenarios }).replies;
    const byKey = new Map(trialRows.map((r) => [slot(r), r]));
    const pairs = scored.rows.flatMap((left) => {
      const right = byKey.get(slot(left));
      return right ? [{ left, right }] : [];
    });
    if (pairs.length !== trialRows.length) throw new ReportError('Unmatched experimental turn');
    const left = pairs.map((p) => p.left),
      right = pairs.map((p) => p.right);
    const metric = (title: string, get: (rows: Reply[]) => string) =>
      `<tr><th scope="row">${title}</th><td>${get(left)}</td><td>${get(right)}</td></tr>`;
    const table = pairs.length
      ? `<table><thead><tr><th>Matched turns only</th><th>${before} · Scored</th><th>${after} · Unscored</th></tr></thead><tbody>
      ${metric('Technical checks passed', (rows) => {
        const s = tally(rows);
        return s.known ? s.passed + ' / ' + s.known + ' · ' + percent(s.passed, s.known) : '—';
      })}
      ${metric('Diagnostic warnings', (rows) => fmt(tally(rows).warnings))}
      ${metric('Mean prompt tokens', (rows) => fmt(mean(rows.map((r) => r.context.prompt_tokens))))}
      ${metric('Mean reply tokens', (rows) => fmt(mean(rows.map((r) => r.context.completion_tokens))))}
      ${metric('Peak prompt budget used', (rows) => {
        const values = rows.map((r) => r.context.prompt_fraction).filter((n) => n !== null);
        return values.length ? percent(Math.max(...values), 1) : '—';
      })}
      ${metric('Turns with history trimmed', (rows) => (rows.every((r) => r.context.engine) ? fmt(tally(rows).pruned) : '—'))}
      </tbody></table>`
      : '';
    const changed =
      replies && extra.replies
        ? pairs.filter(({ left, right }) => replies.lookup(left) !== extra.replies!.lookup(right)).length
        : undefined;
    const turns = pairs
      .map(({ left: a, right: b }) => {
        const same = replies && replies.lookup(a) === extra.replies!.lookup(b);
        return `<details class="context-pair"><summary><b>Turn ${a.turn}</b><span>${esc(a.scenario_id)} · seed ${a.seed}</span>${replies ? '<small>' + (same ? 'Same reply' : 'Different replies') + '</small>' : ''}</summary>
       <div class="pair-evidence">${evidence(a, before + ' · Scored', replies)}${evidence(b, after + ' · Unscored', extra.replies)}</div></details>`;
      })
      .join('');
    return `<section class="section card experiment" id="experiment"><div class="eyebrow">Context experiment · Private</div>
      <h2>${esc(base.model_id)} · ${before} vs ${after}</h2>
      <p>Only ${before} goes to the jury. The ${after} run has no effect on scores, rankings or prizes.</p>
      <p class="caption">${pairs.length} of ${scored.planned} turns matched by scene, seed and turn. Each run keeps its own history. Earlier replies can change what happens next.</p>
      ${pairs.length < scored.planned ? '<p class="incomplete">Some experimental replies are unavailable. Unmatched turns are excluded from this comparison.</p>' : ''}
      ${table}
      ${pairs.length && changed !== undefined ? `<p class="changed"><strong>${changed} of ${pairs.length} replies changed</strong> · Compared by exact text. A different reply may still be equally good.</p>` : ''}
      ${turns}</section>`;
  };
}
