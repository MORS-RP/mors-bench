import { contextComparison, longComparison, type ContextComparison } from './experiment.js';
export type { ContextComparison } from './experiment.js';
import { scanRun } from '@mors-rp/bench-metrics';
import { illustration, logo, themeHead } from './stage.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { charts } from './charts.js';
import { jurySection, validateJury, turnScores, type Jury, type Vote } from './jury.js';
import {
  ReportError,
  validate,
  view,
  participants,
  esc,
  fmt,
  mean,
  percent,
  dot,
  color,
  type Personalization,
  type View,
  type Attempt,
} from './data.js';
import { checkLabel, findings, recommendation, type Finding, type Note } from './findings.js';
export { ReportError, type Personalization, type Participant } from './data.js';

const asset = (file: string) => readFileSync(new URL('../assets/' + file, import.meta.url));
const css = asset('report.css').toString();
const client = asset('report.js').toString();
const hash = createHash('sha256').update(client).digest('base64');

const icons = {
  turns: 'M4 5h16v12H9l-5 4zm4 4h8m-8 4h5',
  checks: 'M21 12a9 9 0 1 1-5-8M8 11l4 4 9-10',
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  state: 'M4 7q0-5 8-5t8 5-8 4-8-4v10q0 5 8 5t8-5V7M4 12q0 5 8 5t8-5',
  printer: 'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zm11-2h1',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  chart: 'M3 19h18M6 15V9m6 6V4m6 11V7',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  flag: 'M5 22V3q4-2 7 0t8 0v11q-4 2-8 0t-7 0',
};
function icon(name: keyof typeof icons) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}
function noun(n: number, singular: string) {
  return fmt(n) + ' ' + singular + (n === 1 ? '' : 's');
}
const ratio = (a: number, b: number) => (b ? `${fmt(a)}<small> / ${fmt(b)}</small>` : '—');
const sum = (values: number[]) => values.reduce((n, v) => n + v, 0);

function overview(v: View) {
  function kpi(name: keyof typeof icons, label: string, value: string, sub: string) {
    return `<div class="kpi"><div class="k-label">${icon(name)}${label}</div><strong>${value}</strong><span>${sub}</span></div>`;
  }
  const done = v.replies.length,
    planned = sum(v.models.map((m) => m.planned));
  const passed = sum(v.models.map((m) => m.passed)),
    failed = sum(v.models.map((m) => m.failed));
  const unknown = sum(v.models.map((m) => m.unknown)),
    missing = sum(v.models.map((m) => m.missing));
  const attempts = v.attempts.length - done;
  const checks = passed + failed;
  const warnings = sum(v.models.map((m) => m.warnings));
  const lore = v.replies.flatMap((r) => r.lore?.entries ?? []);
  const activated = lore.filter((e) => e.activated).length,
    delivered = lore.filter((e) => e.result === 'delivered').length;
  const carry = v.replies.flatMap((r) => (r.state?.carry ? [r.state.carry] : []));
  const equal = sum(carry.map((c) => c.equal)),
    changed = sum(carry.map((c) => c.changed.length)),
    hidden = sum(carry.map((c) => c.unknown));
  const tokens = v.replies.map((r) => r.context.completion_tokens);
  const known = tokens.filter((n) => n !== null);
  const parts = [
    kpi(
      'turns',
      'Successful turns',
      ratio(done, planned),
      attempts ? `Failed attempts · ${attempts}` : done === planned ? 'Run complete' : 'Run incomplete',
    ),
    kpi(
      'checks',
      'Technical checks',
      checks ? ratio(passed, checks) : '—',
      warnings
        ? noun(warnings, 'diagnostic warning') +
            (unknown + missing ? ' · Unresolved ' + (unknown + missing) : '')
        : unknown + missing
          ? `Unresolved · ${unknown + missing}`
          : checks
            ? `Passed · ${percent(passed, checks)}`
            : v.models.some((m) => m.checks)
              ? 'Diagnostics only'
              : 'No checks configured',
    ),
  ];
  if (lore.length)
    parts.push(
      kpi('book', 'Lore in prompt', ratio(delivered, activated), noun(activated, 'lorebook activation')),
    );
  else
    parts.push(
      kpi(
        'chart',
        'Reply length',
        fmt(mean(tokens)),
        known.length
          ? `Mean tokens across ${known.length} ${known.length === 1 ? 'reply' : 'replies'}`
          : 'No token counts',
      ),
    );
  if (carry.length && equal + changed + hidden)
    parts.push(
      kpi(
        'state',
        'State carryover',
        ratio(equal, equal + changed),
        hidden ? `Hidden comparisons · ${hidden}` : 'Matching variable values',
      ),
    );
  else
    parts.push(
      kpi(
        'flag',
        'Repeated replies',
        done ? fmt(v.replies.filter((r) => r.behaviour.repeated_reply).length) : '—',
        'Within the same dialogue',
      ),
    );
  return `<section class="summary card" aria-label="Summary">${parts.join('')}</section>`;
}

function breakdown(v: View) {
  if (!v.models.some((m) => m.checks)) return '';
  const headers = v.models.map((m) => `<th scope="col">${esc(m.id)}</th>`).join('');
  const rows = Object.entries(checkLabel).map(([kind, label]) => {
    const checks = v.models.map((m) => m.rows.flatMap((r) => r.checks.filter((c) => c.kind === kind)));
    if (!checks.some((list) => list.length)) return '';
    const cells = checks.map((list) => {
      const known = list.filter((c) => c.status !== 'unknown' && c.severity !== 'warning');
      const passed = known.filter((c) => c.status === 'passed').length;
      const warnings = list.filter((c) => c.status === 'warning').length;
      const diagnostics = list.filter((c) => c.severity === 'warning' && c.status !== 'unknown').length;
      const technical = known.length
        ? `<em class="${passed === known.length ? 'matched' : 'mismatch'}">${passed} / ${known.length}</em>`
        : '';
      const advice = diagnostics
        ? `<span class="${warnings ? 'warning' : ''}">${noun(warnings, 'warning')} / ${diagnostics}</span>`
        : '';
      return '<td>' + ([technical, advice].filter(Boolean).join('<br>') || '—') + '</td>';
    });
    return `<tr><th scope="row">${label}</th>${cells.join('')}</tr>`;
  });
  const missing = sum(v.models.map((m) => m.missing)),
    unknown = sum(v.models.map((m) => m.unknown));
  return `<div class="breakdown"><h3>Check results</h3><div class="scroll" tabindex="0" role="region" aria-label="Results by check type">
    <table><thead><tr><th>Check</th>${headers}</tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <p class="caption">Technical checks show passes out of known results. Warnings are listed separately and never lower the technical pass rate. Unknown · ${unknown}. No reply · ${missing}.${v.replies.some((r) => r.state) ? ' State checks compare values after each reply. Carryover compares consecutive turns.' : ''}</p></div>`;
}

function comparison(v: View) {
  const columns = [
    'Turns',
    'Prompt tokens',
    'Reply tokens',
    'Peak context',
    'p50, ms',
    'Technical checks',
    'Warnings',
  ];
  const rows = v.models
    .map((m, i) => {
      const times = m.rows.map((r) => r.duration_ms).sort((a, b) => a - b);
      const median = times[Math.ceil(times.length / 2) - 1] ?? null;
      const prompt = mean(m.rows.map((r) => r.context.prompt_tokens));
      const reply = mean(m.rows.map((r) => r.context.completion_tokens));
      const usage = m.rows.flatMap(({ context: c }) =>
        c.prompt_limit && c.prompt_tokens !== null ? [c.prompt_tokens / c.prompt_limit] : [],
      );
      const peak = usage.length ? usage.reduce((a, b) => Math.max(a, b)) : null;
      const known = m.passed + m.failed;
      return `<tr><th scope="row">${dot(color(i))}${esc(m.id)}</th><td data-label="${columns[0]}">${m.rows.length} / ${m.planned}</td>
    <td data-label="${columns[1]}">${fmt(prompt)}</td><td data-label="${columns[2]}">${fmt(reply)}</td><td data-label="${columns[3]}">${peak === null ? '—' : percent(peak, 1)}</td><td data-label="${columns[4]}">${fmt(median)}</td>
    <td data-label="${columns[5]}"><span class="meter">${known ? `<span class="track"><i style="width:${(100 * m.passed) / known}%"></i></span>${m.passed} / ${known}` : '—'}</span></td><td data-label="${columns[6]}">${m.diagnosticPassed + m.warnings ? m.warnings + ' / ' + (m.diagnosticPassed + m.warnings) : '—'}</td></tr>`;
    })
    .join('');
  return `<section class="card section" id="models"><h2>${v.models.length > 1 ? 'Model comparison' : 'Model performance'}</h2>
  <div class="scroll" tabindex="0" role="region" aria-label="Performance by model"><table class="performance"><thead><tr><th>Model</th>${columns.map((label) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
  <p class="caption">Token averages use reported counts. Peak context excludes the reply allowance. Times include model loading. A dash means no data.</p>${breakdown(v)}</section>`;
}

function recommendations(v: View, notes: Note[][]) {
  const groups = new Map<Finding, Map<string, { first: Attempt; count: number }>>();
  notes.forEach((list, i) => {
    const a = v.attempts[i]!;
    for (const key of new Set(list.map((n) => n.key))) {
      if (!groups.has(key)) groups.set(key, new Map());
      const byModel = groups.get(key)!;
      const existing = byModel.get(a.model_id);
      if (existing) existing.count++;
      else byModel.set(a.model_id, { first: a, count: 1 });
    }
  });
  const tips = Array.from(groups, ([key, first], i) => {
    const [title, tip] = recommendation(key);
    const links = Array.from(
      first,
      ([model, { first: a, count }]) =>
        `<a href="#line-${a.line}">${esc(model)} · ${noun(count, 'occurrence')} · ${count > 1 ? 'first on turn' : 'turn'} ${a.turn}${icon('arrow')}</a>`,
    );
    return `<article class="tip-card"><span class="index">${String(i + 1).padStart(2, '0')}</span><div><h3>${title}</h3><p>${tip}</p><div class="links">${links.join('')}</div></div></article>`;
  });
  const planned = sum(v.models.map((m) => m.planned));
  if (v.replies.length < planned)
    tips.push('<p>Some turns have no reply yet. Finish the run before comparing models.</p>');
  if (!v.models.some((m) => m.checks))
    tips.push(
      '<p>Add expectations for key turns. Specify when a lorebook entry should appear in the prompt and when it should stay out.</p>',
    );
  if (!tips.length)
    tips.push(
      '<p>Automated checks found no issues. Try rephrasing the player’s line and running the scene with another seed.</p>',
    );
  return `<section class="section card advice" id="tips"><h2>Suggestions for the author</h2>${tips.join('')}</section>`;
}

// Opt in only for private reports. Bind the evidence to the exact run, then
// look up text only after filtering the view to the recipient's scenarios.
export interface ReplyEvidence {
  sourceDigest: string;
  lookup: (attempt: Attempt) => string | undefined;
  request?: (attempt: Attempt) => string | undefined;
}
export async function readReplies(
  path: string,
  { includeRequests = false }: { includeRequests?: boolean } = {},
): Promise<ReplyEvidence> {
  const replies = new Map<
    number,
    { model_id: string; scenario_id: string; seed: number; turn: number; text: string; user?: string }
  >();
  const { source_digest } = await scanRun(path, (row, _suite, line) => {
    if (row.result.status !== 'ok') return;
    const { model_id, scenario_id, seed, turn } = row;
    const text = row.mors ? row.mors.assistant?.content : row.result.assistant;
    if (typeof text === 'string') {
      // Match the exact user message shown to the jury, including MORS edits.
      const user = includeRequests ? { user: row.mors?.user.content ?? row.user } : {};
      replies.set(line, { model_id, scenario_id, seed, turn, text, ...user });
    }
  });
  function selected(a: Attempt) {
    if (a.status !== 'ok') return;
    const r = replies.get(a.line);
    if (
      !r ||
      r.model_id !== a.model_id ||
      r.scenario_id !== a.scenario_id ||
      r.seed !== a.seed ||
      r.turn !== a.turn
    )
      throw new ReportError('Reply does not match the selected attempt');
    return r;
  }
  return {
    sourceDigest: source_digest,
    lookup: (a) => selected(a)?.text,
    ...(includeRequests ? { request: (a: Attempt) => selected(a)?.user } : {}),
  };
}
function checkSource(digest: string, evidence?: ReplyEvidence) {
  if (evidence && (!digest || evidence.sourceDigest !== digest))
    throw new ReportError('Replies belong to a different run');
}
function hasError(a: Attempt) {
  return a.status === 'error' || a.checks.some((c) => c.status === 'failed');
}
function hasWarning(a: Attempt) {
  return a.status === 'ok' && a.checks.some((c) => c.status === 'warning');
}
function checkDetail(c: Extract<Attempt, { status: 'ok' }>['checks'][number]) {
  const title = { passed: 'Passed', failed: 'Technical error', warning: 'Warning', unknown: 'Unknown' }[
    c.status
  ];
  const parts = [checkLabel[c.kind]];
  if (c.scope === 'speech') parts.push('Direct speech');
  if (c.severity === 'warning' && c.status !== 'warning') parts.push('Diagnostic');
  // Ordinals identify private rules. They are not scores or the expected text.
  if (/^\d+$/.test(c.target)) {
    if (c.kind !== 'exact_answer') parts.push('Rule #' + c.target);
  } else if (c.kind !== 'no_dialogue' || c.status === 'unknown') parts.push(c.target);
  return '<div class="check ' + c.status + '"><b>' + title + '</b> ' + parts.map(esc).join(' · ') + '</div>';
}

function turn(a: Attempt, notes: Note[], votes?: Vote[], replies?: ReplyEvidence) {
  const reply = replies?.lookup(a);
  const request = replies?.request?.(a);
  const user =
    request === undefined
      ? ''
      : `<div class="user-request"><b>User request</b><blockquote dir="auto">${esc(request || 'No user text remained after processing.')}</blockquote></div>`;
  const excerpt =
    reply === undefined
      ? ''
      : `${user}<div class="model-reply"><b>Model reply</b><blockquote dir="auto">${esc(reply || 'No text remained after processing.')}</blockquote></div>`;
  const tone = hasError(a) ? 'error' : notes.length || hasWarning(a) ? 'warn' : 'calm';
  const label =
    (hasError(a) && a.status === 'ok' ? 'Technical error · ' : '') +
    (hasWarning(a) ? 'Warning · ' : '') +
    (notes[0]?.detail ?? (a.status === 'ok' && a.checks.length ? 'Checks passed' : 'No issues flagged'));
  const facts =
    a.status === 'ok'
      ? `<div class="facts"><span>Prompt · ${fmt(a.context.prompt_tokens)} tokens</span><span>Reply · ${fmt(a.context.completion_tokens)} tokens</span><span>Time · ${fmt(a.duration_ms)} ms</span></div>
    ${a.checks.map(checkDetail).join('')}
    ${
      a.lore?.entries
        .filter((e) => e.activated || e.reason === 'budget_cut')
        .map(
          (e) =>
            `<div class="check">${esc(e.ref)} · ${e.result === 'delivered' ? 'delivered' : e.result === 'fired_empty' ? 'empty content' : 'skipped'}</div>`,
        )
        .join('') ?? ''
    }`
      : '';
  return `<details id="line-${a.line}" class="turn ${tone}" data-model="${esc(a.model_id)}" data-scenario="${esc(a.scenario_id)}" data-flag="${notes.length > 0}" data-error="${hasError(a)}" data-warning="${hasWarning(a)}">
    <summary><b>Turn ${a.turn}</b><span>${esc(a.model_id)}</span><span class="issue">${esc(label)}${notes.length > 1 ? ' +' + (notes.length - 1) : ''}</span><span class="location">${esc(a.scenario_id)} · seed ${a.seed} · line ${a.line}</span></summary>
    <div class="evidence">${excerpt}${facts}${votes ? turnScores(votes) : ''}${notes.map((n) => `<p><b>${esc(n.detail)}</b> · ${recommendation(n.key)[1]}</p>`).join('')}</div>
  </details>`;
}

function review(v: View, notes: Note[][], jury?: Jury, replies?: ReplyEvidence) {
  const votes = new Map(jury?.items.map((item) => [item.line, item.votes]));
  function filter(id: string, label: string, options: string[]) {
    if (options.length < 2) return '';
    return `<select id="${id}" aria-label="${label}"><option value="">${label}</option>${options.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select>`;
  }
  const flagged = notes.filter((n) => n.length).length;
  return `<section id="turns" class="section card review"><div class="line-header"><h2>Turn review</h2>
    <div class="filters"><select id="focus" aria-label="Filter turns"><option value="all">All attempts · ${v.attempts.length}</option><option value="flag" ${flagged ? 'selected' : ''}>Needs attention · ${flagged}</option><option value="error">Technical errors · ${v.attempts.filter(hasError).length}</option><option value="warning">Warnings · ${v.attempts.filter(hasWarning).length}</option></select>
    ${filter(
      'model',
      'All models',
      v.models.map((m) => m.id),
    )}${filter('scenario', 'All scenarios', v.scenarios)}</div></div>
    <p class="caption">${replies?.request ? 'Expand a turn to read the user request, the model reply and the checks for that exchange.' : replies ? 'Expand a turn to read the model reply alongside its checks.' : 'Expand a turn to inspect its checks. Reply text is not included in this report. Ask the organizer for an excerpt using the model, scenario, seed and turn shown here.'}</p>
    ${v.attempts.map((a, i) => turn(a, notes[i]!, votes.get(a.line), replies)).join('')}
    <p id="empty" role="status" ${v.attempts.length ? 'hidden' : ''}>No attempts match these filters.</p></section>`;
}

export interface Placement {
  rank: number | null;
  score: number | null;
  entries: number;
}
function placement(p?: Placement) {
  if (!p) return '';
  if (
    !Number.isSafeInteger(p.entries) ||
    p.entries < 1 ||
    (p.rank !== null &&
      (!Number.isSafeInteger(p.rank) || p.rank < 1 || p.rank > p.entries || p.score === null)) ||
    (p.score !== null && (!Number.isFinite(p.score) || p.score < 1 || p.score > 5))
  )
    throw new ReportError('Invalid contest result');
  const place = p.rank === null ? 'Preview · No places awarded' : 'Place ' + p.rank + ' of ' + p.entries;
  const score = p.score === null ? 'Awaiting ratings' : 'Jury score · ' + p.score.toFixed(2) + ' / 5';
  return `<div class="place"><strong>${place}</strong><span>${score}</span></div>`;
}
function render(
  v: View,
  jury?: Jury,
  result?: Placement,
  replies?: ReplyEvidence,
  compare?: (v: View) => string,
  challenge?: (v: View) => string,
) {
  const feedback = jurySection(v, jury);
  const notes = v.attempts.map(findings);
  const author = v.author ? `<span>${icon('user')}${esc(v.author)}</span>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>${esc(v.title)} · MORS Creator Lab</title>${themeHead}<style>${css}</style></head>
<body id="top"><header><div class="wrap bar">
<a class="brand" href="#top" aria-label="MORS Creator Lab">${logo}<span>Creator Lab</span></a>
<nav aria-label="Report sections"><a href="#top">Overview</a><a href="#models">Models</a>${compare ? '<a href="#experiment">Experiment</a>' : ''}${challenge ? '<a href="#long-context">Long Context</a>' : ''}${feedback ? '<a href="#jury">Jury</a>' : ''}<a href="#tips">Suggestions</a><a href="#turns">Turns</a></nav>
<button id="print" type="button">${icon('printer')}Print / PDF</button></div></header>
<main class="wrap"><div class="hero"><div class="heading"><div class="eyebrow">Personal report</div><h1>${esc(v.title)}</h1>
<div class="meta">${author}<span>${icon('layers')}${noun(v.scenarios.length, 'scenario')}</span><span>${icon('chart')}${noun(v.models.length, 'model')}</span></div></div>
<div class="scene" aria-hidden="true">${illustration}</div></div>
${placement(result)}${overview(v)}${charts(v)}${comparison(v)}${compare?.(v) ?? ''}${challenge?.(v) ?? ''}${feedback}${recommendations(v, notes)}${review(v, notes, jury, replies)}
<footer>MORS Bench · Creator Lab <span>Automated checks do not assess writing quality.</span></footer></main>
<script>${client}</script></body></html>`;
}

export function renderReport(
  metrics: unknown,
  options: Personalization = {},
  feedback?: unknown,
  replies?: ReplyEvidence,
  experiment?: ContextComparison,
) {
  const data = validate(metrics);
  checkSource(data.source_digest, replies);
  return render(
    view(data, options),
    validateJury(data, feedback),
    undefined,
    replies,
    contextComparison(data, replies, experiment),
    longComparison(data, replies, experiment),
  );
}

export function renderBatch(
  metrics: unknown,
  manifest: unknown,
  feedback?: unknown,
  placements?: ReadonlyMap<string, Placement>,
  replies?: ReplyEvidence,
  experiment?: ContextComparison,
) {
  const data = validate(metrics);
  checkSource(data.source_digest, replies);
  const jury = validateJury(data, feedback);
  const compare = contextComparison(data, replies, experiment);
  const challenge = longComparison(data, replies, experiment);
  return participants(manifest).map(({ id, ...options }) => ({
    filename: id + '.report.html',
    html: render(view(data, options), jury, placements?.get(id), replies, compare, challenge),
  }));
}
