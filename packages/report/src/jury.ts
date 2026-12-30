import { Ajv } from 'ajv';
import type { Report } from '@mors-rp/bench-metrics';
import { esc, fmt, mean, ReportError, type View } from './data.js';

// The rubric and ballot scale are part of version 0.1. Both the sheet and the report use these labels.
export const rubric = {
  voice: ['Character voice', 'Do the words and actions convey a distinctive personality?'],
  prose: ['Prose', 'Does the writing sound natural? Are the details vivid and precise?'],
  continuity: ['Continuity', 'Does the reply follow the player’s cue and earlier events?'],
  agency: ['Player agency', 'Can the player still decide how to act and feel?'],
} as const;
export type Criterion = keyof typeof rubric;
export const criteria = Object.keys(rubric) as Criterion[];
export type Scores = Record<Criterion, number>;
export interface Vote {
  scores: Scores;
  comment: string;
}
export interface Jury {
  format: 'mors.bench.jury';
  version: '0.1';
  source_digest: string;
  assigned: number;
  received: number;
  items: { line: number; votes: Vote[] }[];
}
export const scoreSchema = {
  type: 'object',
  additionalProperties: false,
  required: criteria,
  properties: Object.fromEntries(criteria.map((k) => [k, { type: 'integer', minimum: 1, maximum: 5 }])),
};
export const commentSchema = { type: 'string', maxLength: 1500 };
export const digestSchema = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const positive = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const valid = new Ajv({ ownProperties: true }).compile<Jury>({
  type: 'object',
  additionalProperties: false,
  required: ['format', 'version', 'source_digest', 'assigned', 'received', 'items'],
  properties: {
    format: { const: 'mors.bench.jury' },
    version: { const: '0.1' },
    source_digest: digestSchema,
    assigned: positive,
    received: positive,
    items: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['line', 'votes'],
        properties: {
          line: positive,
          votes: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['scores', 'comment'],
              properties: { scores: scoreSchema, comment: commentSchema },
            },
          },
        },
      },
    },
  },
});

export function validateJury(metrics: Report, input: unknown): Jury | undefined {
  if (input === undefined) return;
  if (!valid(input) || input.received > input.assigned) throw new ReportError('Invalid jury feedback');
  if (!metrics.source_digest)
    throw new ReportError('Rebuild Metrics from the original journal to attach feedback');
  if (input.source_digest !== metrics.source_digest)
    throw new ReportError('Feedback belongs to a different run');
  const available = new Set(metrics.attempts.filter((a) => a.status === 'ok').map((a) => a.line));
  for (const item of input.items)
    if (!available.delete(item.line) || item.votes.length > input.received)
      throw new ReportError('Invalid, duplicate or unrecognized jury response');
  return input;
}

export function turnScores(votes: Vote[]) {
  if (!votes.length) return '<div class="check">All reviewers skipped this reply.</div>';
  const scores = criteria.map((key) => rubric[key][0] + ' · ' + fmt(mean(votes.map((v) => v.scores[key]))));
  return `<div class="check"><b>Jury ratings for this reply · ${votes.length}</b><br>${scores.join('  /  ')}</div>`;
}

/** Average over replies, giving each rated reply the same weight regardless of abstentions. */
export function criterionMean(items: Jury['items'], key: Criterion) {
  return mean(items.map((item) => mean(item.votes.map((v) => v.scores[key]))));
}
const juryNumber = (n: number | null) =>
  n === null ? '—' : String(Math.round((n + Number.EPSILON) * 100) / 100);

export function jurySection(v: View, jury?: Jury) {
  if (!jury) return '';
  const replies = new Map(v.replies.map((r) => [r.line, r]));
  const selected = jury.items.filter((item) => replies.has(item.line));
  if (!selected.length) return '';
  const rated = selected.filter((item) => item.votes.length);
  const skips = selected.reduce((sum, item) => sum + jury.received - item.votes.length, 0);
  const scores = criteria
    .map((key) => {
      const value = criterionMean(rated, key);
      return `<div class="jury-score"><strong>${rubric[key][0]}</strong><span>${juryNumber(value)} / 5</span>
      <div class="track"><i style="width:${(value ?? 0) * 20}%"></i></div></div>`;
    })
    .join('');
  const table = v.models
    .map((m) => {
      const items = rated.filter((item) => replies.get(item.line)?.model_id === m.id);
      return `<tr><th scope="row">${esc(m.id)}</th><td data-label="Rated replies">${items.length}</td>${criteria.map((k) => `<td data-label="${rubric[k][0]}">${juryNumber(criterionMean(items, k))}</td>`).join('')}</tr>`;
    })
    .join('');
  const comments = rated
    .map(({ line, votes }) => {
      const a = replies.get(line)!;
      const text = votes
        .map((v) => v.comment.trim())
        .filter(Boolean)
        .map((s) => `<blockquote dir="auto">${esc(s)}</blockquote>`)
        .join('');
      if (!text) return '';
      return `<article class="remark"><div class="links"><a href="#line-${line}">${esc(a.model_id)} · ${esc(a.scenario_id)} · seed ${a.seed} · turn ${a.turn} ↗</a></div>${text}</article>`;
    })
    .join('');
  return `<section class="section card jury" id="jury"><h2>Jury scores</h2>
  <p class="caption">Ballots returned · ${jury.received} of ${jury.assigned}. Rated replies — ${rated.length} of ${selected.length} assigned. Individual skips · ${skips}.${selected.length < v.replies.length ? ' Unassigned replies · ' + (v.replies.length - selected.length) + '.' : ''}</p>
  ${
    rated.length
      ? `<div class="jury-grid">${scores}</div>
    ${v.models.length > 1 ? `<div class="scroll" tabindex="0" role="region" aria-label="Jury scores by model"><table><thead><tr><th>Model</th><th>Replies</th>${criteria.map((k) => `<th>${rubric[k][0]}</th>`).join('')}</tr></thead><tbody>${table}</tbody></table></div>` : ''}
    <p class="caption">We average the ratings for each reply first, then give every rated reply equal weight. Skips do not lower the score. Technical checks are separate.</p>`
      : '<p>The panel skipped every assigned reply. No scores were recorded.</p>'
  }
  ${comments ? `<h3>Feedback for the author</h3>${comments}` : ''}</section>`;
}
